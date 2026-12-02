use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::time::{Duration, Instant};

const MAKS_ENTRI: usize = 50_000;

struct Entri {
    n: u32,
    reset_pada: Instant,
}

pub struct PembatasLaju {
    peta: Mutex<HashMap<String, Entri>>,
}

#[derive(Serialize)]
pub struct HasilLaju {
    pub boleh: bool,
    pub sisa: u32,
    pub reset_ms: u64,
}

impl PembatasLaju {
    pub fn baru() -> Self {
        Self {
            peta: Mutex::new(HashMap::with_capacity(1024)),
        }
    }

    pub fn cek(&self, kunci: &str, batas: u32, jendela_ms: u64) -> HasilLaju {
        let batas = batas.max(1);
        let jendela = Duration::from_millis(jendela_ms.max(100));
        let kini = Instant::now();
        let mut peta = self.peta.lock();

        if peta.len() >= MAKS_ENTRI {
            peta.retain(|_, v| v.reset_pada > kini);
            if peta.len() >= MAKS_ENTRI {
                peta.clear();
            }
        }

        let entri = peta.entry(kunci.to_string()).or_insert_with(|| Entri {
            n: 0,
            reset_pada: kini + jendela,
        });

        if kini >= entri.reset_pada {
            entri.n = 0;
            entri.reset_pada = kini + jendela;
        }

        let reset_ms = entri.reset_pada.saturating_duration_since(kini).as_millis() as u64;
        if entri.n >= batas {
            return HasilLaju {
                boleh: false,
                sisa: 0,
                reset_ms,
            };
        }

        entri.n += 1;
        HasilLaju {
            boleh: true,
            sisa: batas - entri.n,
            reset_ms,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn batas_laju_menolak_saat_penuh() {
        let l = PembatasLaju::baru();
        assert!(l.cek("ip:1", 2, 60_000).boleh);
        assert!(l.cek("ip:1", 2, 60_000).boleh);
        let h3 = l.cek("ip:1", 2, 60_000);
        assert!(!h3.boleh);
        assert_eq!(h3.sisa, 0);
    }
}
