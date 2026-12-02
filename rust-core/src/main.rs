mod laju;
mod ml;
mod teks;
mod webhook;

use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use parking_lot::Once;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::{Arc, OnceLock};
use std::time::Instant;

struct AppState {
    mulai: Instant,
    akar: PathBuf,
    token_internal: Option<String>,
    ml: OnceLock<Result<ml::MesinMl, String>>,
    ml_mulai: Once,
    laju: laju::PembatasLaju,
    webhook: Arc<webhook::PekerjaWebhook>,
}

impl AppState {
    fn dapatkan_ml(self: &Arc<Self>) -> Result<&ml::MesinMl, String> {
        self.ml
            .get_or_init(|| match ml::MesinMl::muat(&self.akar) {
                Ok(m) => {
                    eprintln!("[cg-core][ml] model embedding ONNX siap");
                    Ok(m)
                }
                Err(e) => {
                    eprintln!("[cg-core][ml] model tidak tersedia ({e})");
                    Err(e)
                }
            })
            .as_ref()
            .map_err(|e| e.clone())
    }

    fn panaskan_ml_latar(self: &Arc<Self>) {
        let s = Arc::clone(self);
        self.ml_mulai.call_once(|| {
            tokio::task::spawn_blocking(move || {
                let _ = s.dapatkan_ml();
            });
        });
    }
}

fn banding_konstan(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut beda = 0_u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        beda |= x ^ y;
    }
    beda == 0
}

async fn jaga_token(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    req: Request,
    next: Next,
) -> Response {
    if let Some(wajib) = &st.token_internal {
        let diberi = headers
            .get("x-cg-internal-token")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if !banding_konstan(wajib.as_bytes(), diberi.as_bytes()) {
            return (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({ "ok": false, "galat": "token internal tidak sah" })),
            )
                .into_response();
        }
    }
    next.run(req).await
}

#[derive(Serialize)]
struct ResKesehatan {
    ok: bool,
    versi: &'static str,
    uptime_dtk: u64,
    ml_siap: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    ml_galat: Option<String>,
    webhook_siap: bool,
    inferensi: u64,
    hit_cache: u64,
}

async fn rute_kesehatan(State(st): State<Arc<AppState>>) -> Json<ResKesehatan> {
    let (ml_siap, ml_galat, inferensi, hit_cache) = match st.ml.get() {
        Some(Ok(m)) => (
            true,
            None,
            m.total_inferensi.load(Ordering::Relaxed),
            m.hit_cache.load(Ordering::Relaxed),
        ),
        Some(Err(e)) => (false, Some(e.clone()), 0, 0),
        None => {
            st.panaskan_ml_latar();
            (false, None, 0, 0)
        }
    };
    Json(ResKesehatan {
        ok: true,
        versi: env!("CARGO_PKG_VERSION"),
        uptime_dtk: st.mulai.elapsed().as_secs(),
        ml_siap,
        ml_galat,
        webhook_siap: st.webhook.siap(),
        inferensi,
        hit_cache,
    })
}

#[derive(Deserialize)]
struct MintaEmbed {
    teks: String,
    #[serde(default = "jenis_bawaan")]
    jenis: String,
    #[serde(default)]
    sertakan_kode: bool,
}

fn jenis_bawaan() -> String {
    "query".to_string()
}

#[derive(Serialize)]
struct ResEmbed {
    vektor: Option<Vec<f32>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    kode_b64: Option<String>,
}

async fn rute_embed(
    State(st): State<Arc<AppState>>,
    Json(m): Json<MintaEmbed>,
) -> Result<Json<ResEmbed>, (StatusCode, Json<serde_json::Value>)> {
    let hasil = tokio::task::spawn_blocking(move || {
        let mesin = st.dapatkan_ml()?;
        let v = mesin.embed(&m.teks, &m.jenis)?;
        let kode_b64 = if m.sertakan_kode {
            v.as_ref().map(|vec| B64.encode(ml::kode_vektor(vec)))
        } else {
            None
        };
        Ok::<_, String>(ResEmbed {
            vektor: v,
            kode_b64,
        })
    })
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "galat": e.to_string() })),
        )
    })?;

    match hasil {
        Ok(r) => Ok(Json(r)),
        Err(e) => Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "galat": e })),
        )),
    }
}

#[derive(Deserialize)]
struct MintaEmbedBatch {
    butir: Vec<MintaEmbed>,
}

#[derive(Serialize)]
struct ResEmbedBatch {
    hasil: Vec<ResEmbed>,
}

async fn rute_embed_batch(
    State(st): State<Arc<AppState>>,
    Json(m): Json<MintaEmbedBatch>,
) -> Result<Json<ResEmbedBatch>, (StatusCode, Json<serde_json::Value>)> {
    if m.butir.len() > 256 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "galat": "maksimal 256 teks per batch" })),
        ));
    }
    let hasil = tokio::task::spawn_blocking(move || {
        let mesin = st.dapatkan_ml()?;
        let mut out = Vec::with_capacity(m.butir.len());
        for b in m.butir {
            let v = mesin.embed(&b.teks, &b.jenis)?;
            let kode_b64 = if b.sertakan_kode {
                v.as_ref().map(|vec| B64.encode(ml::kode_vektor(vec)))
            } else {
                None
            };
            out.push(ResEmbed {
                vektor: v,
                kode_b64,
            });
        }
        Ok::<_, String>(ResEmbedBatch { hasil: out })
    })
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "galat": e.to_string() })),
        )
    })?;

    match hasil {
        Ok(r) => Ok(Json(r)),
        Err(e) => Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "galat": e })),
        )),
    }
}

#[derive(Deserialize)]
struct MintaKnn {
    vektor: Vec<f32>,
    contoh: Vec<ml::ContohKnn>,
    #[serde(default = "k_bawaan")]
    k: usize,
    #[serde(default = "tau_bawaan")]
    tau: f32,
}

fn k_bawaan() -> usize {
    12
}
fn tau_bawaan() -> f32 {
    0.03
}

async fn rute_knn(
    Json(m): Json<MintaKnn>,
) -> Result<Json<ml::HasilKnn>, (StatusCode, Json<serde_json::Value>)> {
    if m.vektor.len() != ml::DIMENSI {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "galat": "panjang vektor harus 384" })),
        ));
    }
    let hasil = tokio::task::spawn_blocking(move || {
        let decoded: Vec<(Vec<u8>, u8, f32)> = m
            .contoh
            .into_iter()
            .filter_map(|c| B64.decode(c.kode_b64).ok().map(|b| (b, c.label, c.bobot)))
            .collect();
        let refs: Vec<(&[u8], u8, f32)> = decoded
            .iter()
            .map(|(b, l, w)| (b.as_slice(), *l, *w))
            .collect();
        ml::nilai_knn(&m.vektor, &refs, m.k, m.tau)
    })
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "galat": e.to_string() })),
        )
    })?;
    Ok(Json(hasil))
}

#[derive(Deserialize)]
struct MintaTeks {
    teks: String,
}

async fn rute_spam(Json(m): Json<MintaTeks>) -> Json<teks::HasilSpam> {
    Json(teks::periksa_spam(&m.teks))
}

#[derive(Deserialize)]
struct MintaLaju {
    kunci: String,
    batas: u32,
    jendela_ms: u64,
}

async fn rute_laju(State(st): State<Arc<AppState>>, Json(m): Json<MintaLaju>) -> Json<laju::HasilLaju> {
    Json(st.laju.cek(&m.kunci, m.batas, m.jendela_ms))
}

#[derive(Deserialize, Default)]
struct MintaPicuWebhook {
    #[serde(default)]
    menunggu: bool,
}

async fn rute_webhook_picu(
    State(st): State<Arc<AppState>>,
    Json(m): Json<MintaPicuWebhook>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    if !st.webhook.siap() {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "ok": false, "galat": "pekerja webhook belum dikonfigurasi" })),
        ));
    }
    if !m.menunggu {
        st.webhook.picu_latar();
        return Ok(Json(serde_json::json!({ "ok": true, "antre": true })));
    }
    match st.webhook.putaran_kirim().await {
        Ok(terkirim) => Ok(Json(serde_json::json!({ "ok": true, "terkirim": terkirim }))),
        Err(e) => Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "ok": false, "galat": e })),
        )),
    }
}

#[derive(Deserialize)]
struct MintaKirimLangsung {
    url: String,
    rahasia_terenkripsi: Option<String>,
    rahasia_mentah: Option<String>,
    body: String,
}

async fn rute_webhook_langsung(
    State(st): State<Arc<AppState>>,
    Json(m): Json<MintaKirimLangsung>,
) -> Result<Json<webhook::HasilKirim>, (StatusCode, Json<serde_json::Value>)> {
    let rahasia = if let Some(r) = m.rahasia_mentah {
        r
    } else if let Some(enc) = m.rahasia_terenkripsi {
        let rm = st.webhook.rahasia_mesin().ok_or_else(|| {
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(serde_json::json!({ "galat": "RAHASIA_MESIN belum dipasang di cg-core" })),
            )
        })?;
        webhook::dekripsi_rahasia(&enc, rm).map_err(|e| {
            (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "galat": e })),
            )
        })?
    } else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "galat": "rahasia wajib diisi" })),
        ));
    };

    Ok(Json(
        webhook::kirim_ke(st.webhook.klien_http(), &m.url, &rahasia, m.body).await,
    ))
}

async fn sinyal_berhenti() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        if let Ok(mut sig) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            sig.recv().await;
        } else {
            std::future::pending::<()>().await;
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = term => {},
    }
}

#[tokio::main]
async fn main() {
    let bind = std::env::var("RUST_CORE_BIND")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "127.0.0.1:8790".to_string());
    let akar = std::env::var("CG_ROOT_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let token_internal = std::env::var("RUST_CORE_TOKEN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mode_mesin = std::env::var("MODE").ok().as_deref() == Some("mesin");
    let pekerja_webhook = webhook::PekerjaWebhook::baru(
        if mode_mesin {
            std::env::var("DATABASE_URL").ok()
        } else {
            None
        },
        std::env::var("RAHASIA_MESIN").ok(),
    );

    let st = Arc::new(AppState {
        mulai: Instant::now(),
        akar,
        token_internal,
        ml: OnceLock::new(),
        ml_mulai: Once::new(),
        laju: laju::PembatasLaju::baru(),
        webhook: Arc::clone(&pekerja_webhook),
    });

    if std::env::var("TANPA_PANASKAN_ML").ok().as_deref() != Some("1") {
        st.panaskan_ml_latar();
    }

    let (tx_berhenti, rx_berhenti) = tokio::sync::watch::channel(false);
    pekerja_webhook.mulai_loop(rx_berhenti);

    let v1 = Router::new()
        .route("/ml/embed", post(rute_embed))
        .route("/ml/embed-batch", post(rute_embed_batch))
        .route("/ml/knn", post(rute_knn))
        .route("/teks/spam", post(rute_spam))
        .route("/laju/cek", post(rute_laju))
        .route("/webhook/picu", post(rute_webhook_picu))
        .route("/webhook/kirim-langsung", post(rute_webhook_langsung))
        .route_layer(middleware::from_fn_with_state(Arc::clone(&st), jaga_token));

    let app = Router::new()
        .route("/health", get(rute_kesehatan))
        .nest("/v1", v1)
        .layer(DefaultBodyLimit::max(8 * 1024 * 1024))
        .with_state(st);

    let listener = tokio::net::TcpListener::bind(&bind)
        .await
        .unwrap_or_else(|e| panic!("[cg-core] gagal mengikat {bind}: {e}"));
    eprintln!("[cg-core] mendengarkan di http://{bind}");

    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            sinyal_berhenti().await;
            eprintln!("[cg-core] menerima sinyal berhenti, menutup rapi...");
            let _ = tx_berhenti.send(true);
        })
        .await
        .expect("[cg-core] server berhenti dengan galat");
}
