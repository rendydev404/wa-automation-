use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, Mac};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::Notify;
use tokio_postgres::NoTls;

type HmacSha256 = Hmac<Sha256>;

const JEDA_COBA: [i64; 6] = [10, 60, 300, 1800, 7200, 21_600];
const BATAS_AMBIL: i64 = 50;
const PARALEL: usize = 4;
const BATAS_WAKTU_MS: u64 = 5_000;

pub fn sekarang() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Dekripsi format `v1.<iv_b64url>.<tag_b64url>.<isi_b64url>` dari `src/lib/mesin/webhook.ts`.
pub fn dekripsi_rahasia(simpan: &str, rahasia_mesin: &str) -> Result<String, String> {
    let r = rahasia_mesin.trim();
    if r.len() < 16 {
        return Err("RAHASIA_MESIN belum diisi (minimal 16 karakter)".to_string());
    }
    let bagian: Vec<&str> = simpan.split('.').collect();
    if bagian.len() != 4 || bagian[0] != "v1" {
        return Err("format rahasia tidak dikenal".to_string());
    }
    let iv = URL_SAFE_NO_PAD
        .decode(bagian[1])
        .map_err(|_| "iv base64url rusak".to_string())?;
    let tag = URL_SAFE_NO_PAD
        .decode(bagian[2])
        .map_err(|_| "tag base64url rusak".to_string())?;
    let mut isi = URL_SAFE_NO_PAD
        .decode(bagian[3])
        .map_err(|_| "isi base64url rusak".to_string())?;
    if iv.len() != 12 || tag.len() != 16 {
        return Err("panjang iv/tag tidak sah".to_string());
    }
    isi.extend_from_slice(&tag);

    let mut hasher = Sha256::new();
    hasher.update(format!("cg-mesin:{r}").as_bytes());
    let kunci = hasher.finalize();

    let cipher = Aes256Gcm::new_from_slice(&kunci).map_err(|e| e.to_string())?;
    let plain = cipher
        .decrypt(Nonce::from_slice(&iv), isi.as_ref())
        .map_err(|_| "dekripsi AES-256-GCM gagal".to_string())?;
    String::from_utf8(plain).map_err(|_| "rahasia bukan UTF-8".to_string())
}

/// Sama persis dengan `tandaWebhook` di `src/lib/mesin/webhook.ts`.
pub fn tanda_webhook(rahasia: &str, t: i64, body: &str) -> String {
    let mut mac = <HmacSha256 as hmac::Mac>::new_from_slice(rahasia.as_bytes())
        .expect("HMAC menerima panjang kunci apa pun");
    mac.update(format!("{t}.{body}").as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

#[derive(Serialize)]
pub struct HasilKirim {
    pub ok: bool,
    pub status: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub galat: Option<String>,
    pub ms: u64,
}

pub async fn kirim_ke(klien: &reqwest::Client, url: &str, rahasia: &str, body: String) -> HasilKirim {
    let t0 = Instant::now();
    let t = sekarang();
    let tanda = format!("t={t},v1={}", tanda_webhook(rahasia, t, &body));
    let res = klien
        .post(url)
        .header("content-type", "application/json")
        .header("user-agent", "ChatGerCep-Webhook/1")
        .header("x-cg-tanda", tanda)
        .timeout(Duration::from_millis(BATAS_WAKTU_MS))
        .body(body)
        .send()
        .await;
    let ms = t0.elapsed().as_millis() as u64;
    match res {
        Ok(r) => {
            let kode = r.status().as_u16();
            if (200..300).contains(&kode) {
                HasilKirim {
                    ok: true,
                    status: kode,
                    galat: None,
                    ms,
                }
            } else {
                HasilKirim {
                    ok: false,
                    status: kode,
                    galat: Some(format!("HTTP {kode}")),
                    ms,
                }
            }
        }
        Err(e) => {
            let pesan: String = e.to_string().chars().take(200).collect();
            HasilKirim {
                ok: false,
                status: 0,
                galat: Some(pesan),
                ms,
            }
        }
    }
}

pub struct PekerjaWebhook {
    db_url: Option<String>,
    rahasia_mesin: Option<String>,
    klien: reqwest::Client,
    berjalan: AtomicBool,
    lagi: AtomicBool,
    pemicu: Notify,
}

impl PekerjaWebhook {
    pub fn baru(db_url: Option<String>, rahasia_mesin: Option<String>) -> Arc<Self> {
        let klien = reqwest::Client::builder()
            .pool_max_idle_per_host(8)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("gagal membuat klien HTTP webhook");
        Arc::new(Self {
            db_url: db_url.filter(|s| !s.trim().is_empty()),
            rahasia_mesin: rahasia_mesin.filter(|s| s.trim().len() >= 16),
            klien,
            berjalan: AtomicBool::new(false),
            lagi: AtomicBool::new(false),
            pemicu: Notify::new(),
        })
    }

    pub fn siap(&self) -> bool {
        self.db_url.is_some() && self.rahasia_mesin.is_some()
    }

    pub fn picu_latar(&self) {
        self.pemicu.notify_one();
    }

    pub fn klien_http(&self) -> &reqwest::Client {
        &self.klien
    }

    pub fn rahasia_mesin(&self) -> Option<&str> {
        self.rahasia_mesin.as_deref()
    }

    pub async fn putaran_kirim(&self) -> Result<usize, String> {
        let (Some(db_url), Some(rm)) = (&self.db_url, &self.rahasia_mesin) else {
            return Ok(0);
        };
        if self
            .berjalan
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .is_err()
        {
            self.lagi.store(true, Ordering::Release);
            return Ok(0);
        }

        struct Penjaga<'a>(&'a AtomicBool);
        impl Drop for Penjaga<'_> {
            fn drop(&mut self) {
                self.0.store(false, Ordering::Release);
            }
        }
        let _penjaga = Penjaga(&self.berjalan);

        let (mut pg, conn) = tokio_postgres::connect(db_url, NoTls)
            .await
            .map_err(|e| format!("koneksi db gagal: {e}"))?;
        tokio::spawn(async move {
            let _ = conn.await;
        });

        // Pastikan tabel webhook_tujuan sudah ada (instalasi baru mungkin belum migrasi).
        let ada_tabel: bool = pg
            .query_one(
                "SELECT to_regclass('public.webhook_tujuan') IS NOT NULL",
                &[],
            )
            .await
            .and_then(|r| r.try_get(0))
            .unwrap_or(false);
        if !ada_tabel {
            return Ok(0);
        }

        let mut terkirim_total = 0_usize;
        loop {
            self.lagi.store(false, Ordering::Release);
            let baris_tujuan = pg
                .query_opt(
                    "SELECT id, url, aktif, gagal_sejak, rahasia FROM webhook_tujuan ORDER BY id DESC LIMIT 1",
                    &[],
                )
                .await
                .map_err(|e| e.to_string())?;
            let Some(t) = baris_tujuan else {
                break;
            };
            let aktif: bool = t.try_get("aktif").map_err(|e| e.to_string())?;
            if !aktif {
                break;
            }
            let tujuan_id: i32 = t.try_get("id").map_err(|e| e.to_string())?;
            let url: String = t.try_get("url").map_err(|e| e.to_string())?;
            let mut gagal_sejak: Option<i64> = t.try_get("gagal_sejak").map_err(|e| e.to_string())?;
            let rahasia_simpan: String = t.try_get("rahasia").map_err(|e| e.to_string())?;
            let rahasia = dekripsi_rahasia(&rahasia_simpan, rm)?;

            let kini = sekarang();
            // Klaim baris secara atomik dengan FOR UPDATE SKIP LOCKED (menggeser berikut_pada sementara +30 dtk agar pekerja lain tidak mengirim ganda).
            let tx = pg.transaction().await.map_err(|e| e.to_string())?;
            let antre = tx
                .query(
                    "UPDATE webhook_antrean SET berikut_pada = $1
                      WHERE id IN (
                        SELECT id FROM webhook_antrean
                         WHERE status = 'antre' AND berikut_pada <= $2 AND tujuan_id = $3
                         ORDER BY berikut_pada, id LIMIT $4
                         FOR UPDATE SKIP LOCKED
                      )
                      RETURNING id, coba, isi::text AS isi_teks",
                    &[&(kini + 30), &kini, &tujuan_id, &BATAS_AMBIL],
                )
                .await
                .map_err(|e| e.to_string())?;
            tx.commit().await.map_err(|e| e.to_string())?;

            let n_antre = antre.len();
            if n_antre == 0 {
                break;
            }

            for kelompok in antre.chunks(PARALEL) {
                let mut futs = Vec::with_capacity(kelompok.len());
                for r in kelompok {
                    let id: i64 = r.try_get("id").map_err(|e| e.to_string())?;
                    let coba: i16 = r.try_get("coba").map_err(|e| e.to_string())?;
                    let body: String = r.try_get("isi_teks").map_err(|e| e.to_string())?;
                    let klien = self.klien.clone();
                    let u = url.clone();
                    let sec = rahasia.clone();
                    futs.push(async move { (id, coba, kirim_ke(&klien, &u, &sec, body).await) });
                }

                let mut hasil_kelompok = Vec::with_capacity(futs.len());
                let handles: Vec<_> = futs.into_iter().map(tokio::spawn).collect();
                for h in handles {
                    if let Ok(res) = h.await {
                        hasil_kelompok.push(res);
                    }
                }

                let mut ok_kelompok = 0_usize;
                for (id, coba_lama, h) in &hasil_kelompok {
                    let k = sekarang();
                    if h.ok {
                        pg.execute(
                            "UPDATE webhook_antrean SET status = 'terkirim', coba = coba + 1, galat = NULL WHERE id = $1",
                            &[id],
                        )
                        .await
                        .map_err(|e| e.to_string())?;
                        ok_kelompok += 1;
                    } else {
                        let coba: i16 = coba_lama + 1;
                        if (coba as usize) >= JEDA_COBA.len() {
                            pg.execute(
                                "UPDATE webhook_antrean SET status = 'gagal', coba = $1, galat = $2 WHERE id = $3",
                                &[&coba, &h.galat, id],
                            )
                            .await
                            .map_err(|e| e.to_string())?;
                        } else {
                            let berikut = k + JEDA_COBA[(coba - 1) as usize];
                            pg.execute(
                                "UPDATE webhook_antrean SET coba = $1, berikut_pada = $2, galat = $3 WHERE id = $4",
                                &[&coba, &berikut, &h.galat, id],
                            )
                            .await
                            .map_err(|e| e.to_string())?;
                        }
                    }
                }

                terkirim_total += ok_kelompok;
                if ok_kelompok > 0 && gagal_sejak.is_some() {
                    pg.execute(
                        "UPDATE webhook_tujuan SET gagal_sejak = NULL WHERE id = $1",
                        &[&tujuan_id],
                    )
                    .await
                    .map_err(|e| e.to_string())?;
                    gagal_sejak = None;
                } else if ok_kelompok == 0 && !hasil_kelompok.is_empty() && gagal_sejak.is_none() {
                    pg.execute(
                        "UPDATE webhook_tujuan SET gagal_sejak = $1 WHERE id = $2",
                        &[&kini, &tujuan_id],
                    )
                    .await
                    .map_err(|e| e.to_string())?;
                    gagal_sejak = Some(kini);
                }
            }

            if (n_antre as i64) == BATAS_AMBIL {
                self.lagi.store(true, Ordering::Release);
            }
            if !self.lagi.load(Ordering::Acquire) {
                break;
            }
        }
        Ok(terkirim_total)
    }

    pub fn mulai_loop(self: &Arc<Self>, mut berhenti: tokio::sync::watch::Receiver<bool>) {
        if !self.siap() {
            return;
        }
        let w = Arc::clone(self);
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(5));
            loop {
                tokio::select! {
                    _ = berhenti.changed() => break,
                    _ = interval.tick() => {},
                    _ = w.pemicu.notified() => {},
                }
                if *berhenti.borrow() {
                    break;
                }
                if let Err(e) = w.putaran_kirim().await {
                    eprintln!("[cg-core][webhook] putaran gagal: {e}");
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use aes_gcm::aead::OsRng;
    use aes_gcm::AeadCore;

    #[test]
    fn dekripsi_dan_hmac_kompatibel_dengan_node() {
        let rm = "rahasia-mesin-minimal-16-karakter";
        let asli = "whsec_uji_1234567890";
        let mut hasher = Sha256::new();
        hasher.update(format!("cg-mesin:{rm}").as_bytes());
        let kunci = hasher.finalize();
        let cipher = Aes256Gcm::new_from_slice(&kunci).unwrap();
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let ct_with_tag = cipher.encrypt(&nonce, asli.as_bytes()).unwrap();
        let (isi, tag) = ct_with_tag.split_at(ct_with_tag.len() - 16);
        let simpan = format!(
            "v1.{}.{}.{}",
            URL_SAFE_NO_PAD.encode(nonce),
            URL_SAFE_NO_PAD.encode(tag),
            URL_SAFE_NO_PAD.encode(isi)
        );

        let hasil = dekripsi_rahasia(&simpan, rm).unwrap();
        assert_eq!(hasil, asli);

        let sig = tanda_webhook("whsec_abc", 1700000000, r#"{"ok":true}"#);
        assert_eq!(sig.len(), 64);
    }
}
