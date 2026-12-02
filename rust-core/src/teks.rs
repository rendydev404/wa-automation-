use regex::Regex;
use serde::Serialize;
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

const AMBANG: u32 = 5;
const KUAT: u32 = 3;
const PENDUKUNG: u32 = 1;

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct HasilSpam {
    pub spam: bool,
    pub skor: u32,
    pub sinyal: Vec<String>,
}

struct Sinyal {
    nama: &'static str,
    bobot: u32,
    pola: Regex,
    padat: Option<Regex>,
}

struct KumpulanPola {
    kata_leet: Regex,
    awal_huruf: Regex,
    ada_leet: Regex,
    sinyal: Vec<Sinyal>,
    tautan: Regex,
    konteks_korban: Regex,
}

fn r_ascii_b(pola_js: &str) -> Regex {
    let diubah = pola_js.replace(r"\b", r"(?-u:\b)").replace(r"\d", "[0-9]");
    Regex::new(&diubah).expect("regex sinyal spam harus valid")
}

fn pola() -> &'static KumpulanPola {
    static POLA: OnceLock<KumpulanPola> = OnceLock::new();
    POLA.get_or_init(|| {
        let daftar: &[(&str, u32, &str, Option<&str>)] = &[
            ("slot gacor", KUAT, r"\bslot\s*(gacor|online|88|777|resmi|terpercaya|deposit|depo)\b", Some(r"slot(gacor|online)")),
            ("maxwin", KUAT, r"\bmax\s*win\b|\bmaxwin\b", Some(r"maxwin")),
            ("togel", KUAT, r"\btogel\b|\btoto\s*(gelap|macau|hk|sgp|sdy|online)\b|\bcolok\s*(bebas|jitu|naga|macau)\b|\b(bayaran|diskon)\s*[234]d\b|\bpasaran\s*(hk|sgp|sdy|macau)\b", Some(r"togel")),
            ("judi online", KUAT, r"\bjudi\s*(online|bola|slot|kartu)\b|\bjudol\b", Some(r"judionline")),
            ("kasino", KUAT, r"\b(casino|kasino|live\s*casino)\b", None),
            ("nama situs/permainan judi", KUAT, r"\b(sbobet|pragmatic\s*play|pg\s*soft|gates?\s*of\s*olympus|mahjong\s*ways?|sweet\s*bonanza|starlight\s*princess|aztec\s*gems|koi\s*gate|spaceman|wild\s*west\s*gold)\b", Some(r"(gatesofolympus|mahjongways|sweetbonanza|starlightprincess|pragmaticplay)")),
            ("scatter/rtp", KUAT, r"\bscatter\s*(hitam|merah|emas)\b|\brtp\s*(live|slot|tertinggi|hari\s*ini|gacor)\b|\bbocoran\s*(rtp|slot|pola|admin)\b|\bpola\s*(gacor|slot|maxwin)\b", None),
            ("situs judi", KUAT, r"\b(situs|link|web|bandar|agen)\s*(gacor|slot|judi|togel|bola|toto|casino|terpercaya\s*(slot|judi))\b", None),
            ("taruhan", KUAT, r"\b(mix\s*)?parlay\b|\bpoker\s*online\b|\bdomino\s*(qq|qiu\s*qiu)\b|\bsabung\s*ayam\s*online\b|\bbet\s*(bola|online)\b", None),
            ("janji menang", KUAT, r"\b(anti\s*rungkad|garansi\s*kekalahan|dijamin\s*(menang|jp|wd|maxwin)|pasti\s*(jp|wd|maxwin))\b", None),
            ("depo/wd", KUAT, r"\bmin(imal|\.)?\s*depo(sit)?\s*\d+|\bdepo(sit)?\s*\d+\s*(rb|ribu|k)\s*(bisa\s*|langsung\s*|dapat\s*)?(wd|maxwin|jp|main|spin)\b|\bwd\s*(berapa\s*pun|berapapun)\b|\bdepo(sit)?\s*(via\s*)?(pulsa|dana|ovo|qris)\s*tanpa\s*potongan\b", None),
            ("bonus member baru", KUAT, r"\bbonus\s*(new\s*member|member\s*baru|deposit|harian|cashback|rollingan|to)\b|\b(freebet|free\s*(spin|chip|bet))\b", None),
            ("slot", PENDUKUNG, r"\bslot\b", None),
            ("gacor", PENDUKUNG, r"\bgacor\b", None),
            ("depo", PENDUKUNG, r"\bdepo(sit)?\b", None),
            ("wd", PENDUKUNG, r"\b(wd|withdraw|tarik\s*dana)\b", None),
            ("jackpot", PENDUKUNG, r"\b(jackpot|jp|x\s?(100|250|500|1000|5000))\b", None),
            ("rtp/scatter", PENDUKUNG, r"\b(rtp|scatter|rungkad|zeus|olympus|mahjong)\b", None),
            ("ajakan daftar", PENDUKUNG, r"\b(daftar|join|gabung)\s*(sekarang|skrg|disini|di\s*sini|langsung|yuk)\b|\blink\s*(alternatif|daftar|login)\b|\b(new\s*member|member\s*baru)\b", None),
            ("cuan/menang", PENDUKUNG, r"\b(cuan|menang\s*(besar|banyak|terus)|hoki|modal\s*receh|modal\s*kecil)\b", None),
            ("bonus", PENDUKUNG, r"\bbonus\s*\d+\s*%|\bcashback\s*\d+\s*%", None),
            ("angka togel", PENDUKUNG, r"\b[234]d\b", None),
        ];

        KumpulanPola {
            kata_leet: Regex::new(r"[\p{L}\p{N}@$!|]+").unwrap(),
            awal_huruf: Regex::new(r"^[\p{L}@$!|]").unwrap(),
            ada_leet: Regex::new(r"[0-9@$!|]").unwrap(),
            sinyal: daftar
                .iter()
                .map(|&(nama, bobot, p, pd)| Sinyal {
                    nama,
                    bobot,
                    pola: r_ascii_b(p),
                    padat: pd.map(|s| Regex::new(s).unwrap()),
                })
                .collect(),
            tautan: r_ascii_b(r"(https?://|www\.|\b(bit\.ly|s\.id|t\.me|wa\.me|linktr\.ee|cutt\.ly|tinyurl\.com)\b|\b[a-z0-9-]{3,}\.(com|net|org|xyz|top|site|online|vip|club|live|bet|win|pro|cc|asia|link|store|fun|icu|me)\b)"),
            konteks_korban: r_ascii_b(r"\b(korban|kecanduan|ketagihan|candu|terjerat|tertipu|ditipu|penipuan|lapor(an|kan)?|melaporkan|berhenti|konsultasi|konseling|rehabilitasi|terapi|hutang|utang|suami|istri|anak\s*saya|bahaya|haram|blokir)\b"),
        }
    })
}

fn buang_tak_terlihat(c: char) -> bool {
    matches!(
        c,
        '\u{0300}'..='\u{036f}'
            | '\u{200b}'..='\u{200d}'
            | '\u{2060}'
            | '\u{feff}'
            | '\u{00ad}'
    )
}

fn leet_char(c: char) -> char {
    match c {
        '0' => 'o',
        '1' => 'i',
        '3' => 'e',
        '4' => 'a',
        '5' => 's',
        '7' => 't',
        '@' => 'a',
        '$' => 's',
        '!' => 'i',
        '|' => 'l',
        _ => c,
    }
}

pub fn normalisasi(teks: &str) -> (String, String, String) {
    let polos: String = teks
        .nfkc()
        .collect::<String>()
        .nfd()
        .filter(|&c| !buang_tak_terlihat(c))
        .collect::<String>()
        .to_lowercase();

    let p = pola();
    let kata = p
        .kata_leet
        .replace_all(&polos, |caps: &regex::Captures| {
            let k = &caps[0];
            if p.awal_huruf.is_match(k) && p.ada_leet.is_match(k) {
                k.chars().map(leet_char).collect::<String>()
            } else {
                k.to_string()
            }
        })
        .into_owned();

    let padat: String = kata.chars().filter(|c| c.is_ascii_lowercase()).collect();
    (polos, kata, padat)
}

pub fn periksa_spam(teks: &str) -> HasilSpam {
    if teks.is_empty() || teks.encode_utf16().count() < 8 {
        return HasilSpam {
            spam: false,
            skor: 0,
            sinyal: Vec::new(),
        };
    }

    let p = pola();
    let (polos, kata, padat) = normalisasi(teks);
    let mut sinyal = Vec::new();
    let mut skor = 0_u32;
    let mut kuat = 0_u32;
    let mut sisa = [polos.clone(), kata.clone()];

    for s in &p.sinyal {
        let cocok = if s.bobot == KUAT {
            s.pola.is_match(&polos)
                || s.pola.is_match(&kata)
                || s.padat.as_ref().is_some_and(|pd| pd.is_match(&padat))
        } else {
            s.pola.is_match(&sisa[0]) || s.pola.is_match(&sisa[1])
        };

        if cocok {
            sinyal.push(s.nama.to_string());
            skor += s.bobot;
            if s.bobot == KUAT {
                kuat += 1;
                sisa[0] = s.pola.replace_all(&sisa[0], " ").into_owned();
                sisa[1] = s.pola.replace_all(&sisa[1], " ").into_owned();
            }
        }
    }

    if p.konteks_korban.is_match(&kata) {
        sinyal.push("konteks korban/laporan (diserahkan ke AI)".to_string());
        return HasilSpam {
            spam: false,
            skor,
            sinyal,
        };
    }

    if p.tautan.is_match(&polos) {
        sinyal.push("tautan".to_string());
        skor += PENDUKUNG;
    }

    let mut jumlah_emoji = 0_usize;
    let mut ada_mesin_slot = false;
    for ch in teks.chars() {
        if ch == '\u{1F3B0}' {
            ada_mesin_slot = true;
            jumlah_emoji += 1;
        } else if matches!(
            ch,
            '\u{1F4B0}' | '\u{1F4B8}' | '\u{1F525}' | '\u{1F3B2}' | '\u{1F911}' | '\u{1F48E}'
        ) {
            jumlah_emoji += 1;
        }
    }
    if jumlah_emoji >= 2 || ada_mesin_slot {
        sinyal.push("emoji promosi".to_string());
        skor += PENDUKUNG;
    }

    HasilSpam {
        spam: kuat >= 1 && skor >= AMBANG,
        skor,
        sinyal,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deteksi_judol_dan_aman_untuk_pelanggan() {
        let j = periksa_spam("Yuk daftar sekarang di S1OT G4C0R resmi min depo 10rb langsung maxwin 🎰🔥 https://bit.ly/xyz");
        assert!(j.spam);
        assert!(j.skor >= 5);

        let aman = periksa_spam("Halo kak, untuk hari Sabtu masih ada slot kosong jam 3 sore? Mau DP dulu");
        assert!(!aman.spam);

        let korban = periksa_spam("Kak suami saya kecanduan slot gacor maxwin terus, ada layanan konseling?");
        assert!(!korban.spam);
    }
}
