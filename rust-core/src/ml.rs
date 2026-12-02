use lru::LruCache;
use ort::environment::Environment;
use ort::session::{builder::GraphOptimizationLevel, Session};
use ort::value::TensorRef;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::num::NonZeroUsize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use tokenizers::Tokenizer;

pub const DIMENSI: usize = 384;
const MAKS_TOKEN: usize = 128;
const MAKS_CACHE: usize = 1_000;

static ORT_ENV: OnceLock<Result<Environment, String>> = OnceLock::new();

fn temukan_dylib_ort(akar: &Path) -> Option<PathBuf> {
    if let Ok(p) = std::env::var("ORT_DYLIB_PATH") {
        let pb = PathBuf::from(p.trim());
        if pb.exists() {
            return Some(pb);
        }
    }
    let kandidat: &[&str] = if cfg!(target_os = "windows") {
        &[
            "node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime.dll",
            "node_modules/onnxruntime-node/bin/napi-v6/win32/arm64/onnxruntime.dll",
            "../node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime.dll",
        ]
    } else if cfg!(target_os = "macos") {
        &[
            "node_modules/onnxruntime-node/bin/napi-v6/darwin/arm64/libonnxruntime.1.dylib",
            "../node_modules/onnxruntime-node/bin/napi-v6/darwin/arm64/libonnxruntime.1.dylib",
        ]
    } else {
        &[
            "node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime.so.1",
            "node_modules/onnxruntime-node/bin/napi-v6/linux/arm64/libonnxruntime.so.1",
            "../node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime.so.1",
        ]
    };
    for rel in kandidat {
        let p = akar.join(rel);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

fn pastikan_ort(akar: &Path) -> Result<Environment, String> {
    ORT_ENV
        .get_or_init(|| {
            let dylib = temukan_dylib_ort(akar)
                .ok_or_else(|| "pustaka dinamis onnxruntime tidak ditemukan (set ORT_DYLIB_PATH atau pasang node_modules/onnxruntime-node)".to_string())?;
            ort::init_from(dylib)
                .map_err(|e| format!("gagal inisialisasi ort: {e}"))?
                .build()
                .map_err(|e| format!("gagal build environment ort: {e}"))
        })
        .clone()
}

pub struct MesinMl {
    sesi: Mutex<Session>,
    tokenizer: Tokenizer,
    pakai_tipe: bool,
    nama_keluaran: String,
    cache: Mutex<LruCache<String, Vec<f32>>>,
    pub hit_cache: AtomicU64,
    pub total_inferensi: AtomicU64,
}

impl MesinMl {
    pub fn muat(akar: &Path) -> Result<Self, String> {
        let env = pastikan_ort(akar)?;
        let dir = if akar.join("ml/model/model.onnx").exists() {
            akar.join("ml/model")
        } else if akar.join("../ml/model/model.onnx").exists() {
            akar.join("../ml/model")
        } else {
            return Err(format!(
                "berkas ml/model/model.onnx tidak ditemukan dari {}",
                akar.display()
            ));
        };

        let mut tok = Tokenizer::from_file(dir.join("tokenizer.json"))
            .map_err(|e| format!("gagal memuat tokenizer.json: {e}"))?;
        let _ = tok.with_truncation(None);
        tok.with_padding(None);

        let sesi = Session::builder(&env)
            .map_err(|e| format!("builder sesi gagal: {e}"))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| format!("optimasi grafik gagal: {e}"))?
            .with_intra_threads(1)
            .map_err(|e| format!("set intra_threads gagal: {e}"))?
            .with_inter_threads(1)
            .map_err(|e| format!("set inter_threads gagal: {e}"))?
            .with_memory_pattern(false)
            .map_err(|e| format!("set memory_pattern gagal: {e}"))?
            .commit_from_file(dir.join("model.onnx"))
            .map_err(|e| format!("gagal memuat model.onnx: {e}"))?;

        let pakai_tipe = sesi.inputs().iter().any(|i| i.name() == "token_type_ids");
        let nama_keluaran = sesi
            .outputs()
            .first()
            .map(|o| o.name().to_string())
            .ok_or_else(|| "model tidak punya output".to_string())?;

        Ok(Self {
            sesi: Mutex::new(sesi),
            tokenizer: tok,
            pakai_tipe,
            nama_keluaran,
            cache: Mutex::new(LruCache::new(NonZeroUsize::new(MAKS_CACHE).unwrap())),
            hit_cache: AtomicU64::new(0),
            total_inferensi: AtomicU64::new(0),
        })
    }

    pub fn embed(&self, teks_mentah: &str, jenis: &str) -> Result<Option<Vec<f32>>, String> {
        let isi = rapikan_teks(teks_mentah);
        if isi.is_empty() {
            return Ok(None);
        }
        let jenis_bersih = if jenis == "passage" { "passage" } else { "query" };
        let kunci = format!("{jenis_bersih}: {isi}");

        if let Some(v) = self.cache.lock().get(&kunci).cloned() {
            self.hit_cache.fetch_add(1, Ordering::Relaxed);
            return Ok(Some(v));
        }

        let enc = self
            .tokenizer
            .encode(kunci.as_str(), true)
            .map_err(|e| format!("tokenisasi gagal: {e}"))?;
        let ids_u32 = enc.get_ids();
        let n = ids_u32.len().min(MAKS_TOKEN);
        if n == 0 {
            return Ok(None);
        }

        let input_ids: Vec<i64> = ids_u32[..n].iter().map(|&x| x as i64).collect();
        let attention_mask = vec![1_i64; n];

        let v = {
            let mut sesi = self.sesi.lock();
            let t_ids =
                TensorRef::from_array_view(([1_usize, n], input_ids.as_slice())).map_err(|e| e.to_string())?;
            let t_mask = TensorRef::from_array_view(([1_usize, n], attention_mask.as_slice()))
                .map_err(|e| e.to_string())?;

            let mut v = vec![0.0_f32; DIMENSI];
            if self.pakai_tipe {
                let token_type = vec![0_i64; n];
                let t_type = TensorRef::from_array_view(([1_usize, n], token_type.as_slice()))
                    .map_err(|e| e.to_string())?;
                let out = sesi
                    .run(ort::inputs![
                        "input_ids" => t_ids,
                        "attention_mask" => t_mask,
                        "token_type_ids" => t_type,
                    ])
                    .map_err(|e| format!("inferensi gagal: {e}"))?;
                ekstrak_mean_pool(&out[self.nama_keluaran.as_str()], n, &mut v)?;
            } else {
                let out = sesi
                    .run(ort::inputs![
                        "input_ids" => t_ids,
                        "attention_mask" => t_mask,
                    ])
                    .map_err(|e| format!("inferensi gagal: {e}"))?;
                ekstrak_mean_pool(&out[self.nama_keluaran.as_str()], n, &mut v)?;
            }
            v
        };

        self.total_inferensi.fetch_add(1, Ordering::Relaxed);
        self.cache.lock().put(kunci, v.clone());
        Ok(Some(v))
    }
}

fn ekstrak_mean_pool(
    val: &ort::value::Value,
    n: usize,
    v: &mut [f32],
) -> Result<(), String> {
    let (_bentuk, data) = val
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("ekstrak tensor gagal: {e}"))?;
    if data.len() < n * DIMENSI {
        return Err(format!(
            "ukuran keluaran model terlalu kecil: {} < {}",
            data.len(),
            n * DIMENSI
        ));
    }
    for i in 0..n {
        let off = i * DIMENSI;
        for j in 0..DIMENSI {
            v[j] += data[off + j];
        }
    }
    let mut norma_kuadrat = 0.0_f32;
    for &x in v.iter() {
        norma_kuadrat += x * x;
    }
    let norma = norma_kuadrat.sqrt();
    let pembagi = if norma > 0.0 { norma } else { 1.0 };
    for x in v.iter_mut() {
        *x /= pembagi;
    }
    Ok(())
}

/// Sama persis dengan embed.ts: spasi beruntun dilebur jadi satu spasi ASCII, trim, potong 600 unit UTF-16.
pub fn rapikan_teks(teks: &str) -> String {
    let mut hasil = String::with_capacity(teks.len().min(620));
    let mut spasi = false;
    for ch in teks.chars() {
        if ch.is_whitespace() {
            if !hasil.is_empty() {
                spasi = true;
            }
        } else {
            if spasi {
                hasil.push(' ');
                spasi = false;
            }
            hasil.push(ch);
        }
    }
    potong_utf16(&hasil, 600)
}

fn potong_utf16(s: &str, maks_unit: usize) -> String {
    let mut unit = 0;
    let mut batas_byte = s.len();
    for (idx, ch) in s.char_indices() {
        let len16 = ch.len_utf16();
        if unit + len16 > maks_unit {
            batas_byte = idx;
            break;
        }
        unit += len16;
    }
    s[..batas_byte].to_string()
}

/// Kuantisasi float32 ternormalisasi -> 388 byte (f32 LE skala + 384 i8), kompatibel 100% dengan prospek-def.ts `kodeVektor`.
pub fn kode_vektor(v: &[f32]) -> [u8; 4 + DIMENSI] {
    let mut maks = 0.0_f32;
    for &x in v.iter().take(DIMENSI) {
        let a = x.abs();
        if a > maks {
            maks = a;
        }
    }
    let skala = if maks > 0.0 { maks / 127.0 } else { 1.0 };
    let mut out = [0_u8; 4 + DIMENSI];
    out[..4].copy_from_slice(&skala.to_le_bytes());
    for i in 0..DIMENSI {
        // Sama dengan Math.round JS untuk nilai di [-127, 127]
        let r = (v[i] / skala).round().clamp(-128.0, 127.0) as i8;
        out[4 + i] = r as u8;
    }
    out
}

#[derive(Deserialize)]
pub struct ContohKnn {
    /// Base64 dari 388 byte kode_vektor
    pub kode_b64: String,
    pub label: u8,
    pub bobot: f32,
}

#[derive(Serialize)]
pub struct HasilKnn {
    pub p: [f64; 4],
    pub label: &'static str,
    #[serde(rename = "simMaks")]
    pub sim_maks: f32,
}

const LABEL: [&str; 4] = ["prospek", "netral", "selesai", "bukan"];

pub fn nilai_knn(v: &[f32], contoh: &[(&[u8], u8, f32)], k: usize, tau: f32) -> HasilKnn {
    let k = k.max(1);
    let tau = if tau > 0.0 { tau } else { 0.03 };
    let mut sims = vec![-2.0_f32; k];
    let mut labs = vec![0_u8; k];
    let mut bobs = vec![0.0_f32; k];

    for &(kode, label, bobot) in contoh {
        if kode.len() != 4 + DIMENSI || label >= 4 {
            continue;
        }
        let skala = f32::from_le_bytes([kode[0], kode[1], kode[2], kode[3]]);
        let vek = &kode[4..4 + DIMENSI];
        let mut s = 0.0_f32;
        for j in 0..DIMENSI {
            s += (vek[j] as i8 as f32) * v[j];
        }
        s *= skala;
        if s <= sims[k - 1] {
            continue;
        }
        let mut pos = k - 1;
        while pos > 0 && sims[pos - 1] < s {
            sims[pos] = sims[pos - 1];
            labs[pos] = labs[pos - 1];
            bobs[pos] = bobs[pos - 1];
            pos -= 1;
        }
        sims[pos] = s;
        labs[pos] = label;
        bobs[pos] = bobot;
    }

    let sim_maks = sims[0];
    if sim_maks <= -2.0 {
        return HasilKnn {
            p: [0.0, 1.0, 0.0, 0.0],
            label: "netral",
            sim_maks: 0.0,
        };
    }

    let mut p = [0.0_f64; 4];
    for i in 0..k {
        if sims[i] <= -2.0 {
            break;
        }
        let w = (bobs[i] as f64) * (((sims[i] - sim_maks) / tau) as f64).exp();
        p[labs[i] as usize] += w;
    }
    let total: f64 = p.iter().sum();
    let pembagi = if total > 0.0 { total } else { 1.0 };
    for x in &mut p {
        *x /= pembagi;
    }
    let mut terbaik = 0;
    for i in 1..4 {
        if p[i] > p[terbaik] {
            terbaik = i;
        }
    }
    HasilKnn {
        p,
        label: LABEL[terbaik],
        sim_maks,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kuantisasi_dan_knn_akurat() {
        let mut v = vec![0.0_f32; DIMENSI];
        for (i, x) in v.iter_mut().enumerate() {
            *x = ((i as f32) * 1.1).sin();
        }
        let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
        for x in &mut v {
            *x /= norm;
        }
        let kode = kode_vektor(&v);
        assert_eq!(kode.len(), 388);
        let h = nilai_knn(&v, &[(&kode, 0, 1.0)], 12, 0.03);
        assert_eq!(h.label, "prospek");
        assert!((h.sim_maks - 1.0).abs() < 0.005);
    }
}
