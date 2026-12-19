# Rencana: WhatsApp otomatis Clorismen (nomor resmi SendWia + ChatGerCep)

Tanggal: 2026-12-19. Status: **rencana, belum ada kode yang diubah**.

## Tujuan

1. Pembeli website Clorismen mendapat WhatsApp otomatis dari **nomor resmi** (terima kasih, resi, dan seterusnya).
2. Balasannya dijawab **AI ChatGerCep** di nomor yang sama selama jatah gratis 1.000 balasan per bulan masih ada.
3. Jatah hampir habis: pembeli diarahkan ke nomor ChatGerCep yang di-scan QR, gratis tanpa batas.
4. Biaya WhatsApp hanya muncul saat **kita yang chat duluan**.

Nomor yang dipakai: nomor Official SendWia yang sekarang tersambung ke CRM ChatGerCep.

## Alur

```
Pembeli bayar di clorismen.co.id
   -> Panel Clorismen memanggil API ChatGerCep (nama, nomor WA, produk)
   -> ChatGerCep mengirim template lewat SendWia                      [bayar]
Pembeli membalas
   -> SendWia meneruskan ke ChatGerCep
   -> jatah masih ada  : AI menjawab di nomor resmi                   [gratis]
   -> jatah hampir habis: dikirimi tautan ke nomor QR, AI lanjut di sana [gratis]
   -> setiap chat dilaporkan ke Panel Clorismen; admin bisa ambil alih
```

## Kondisi sekarang

| Bagian | Keadaan |
|---|---|
| Mesin ChatGerCep Clorismen | Jalan, menjawab chat di nomor QR dengan data Clorismen. Perlu diperbarui supaya mengenal nomor resmi |
| Laporan chat mesin -> panel | Sudah jalan (`WebhookController::whatsapp`, mode otak = engine). Panel juga menyusulkan data pesanan/resi bila ditanya |
| Pesan setelah bayar & resi | Titik pemanggilnya sudah ada (`MemberService::onOrderPaid`, `onOrderShipped`), nomor resminya belum dipasang |
| Pengingat belum bayar, H+30, H+45 | Sudah ada (`RetentionAutomationService`), akan dipindah ke nomor resmi |
| Nomor resmi | Di SendWia, Official + Sistem TopUp |

## Tahap 0: persiapan

**Pemilik:**
1. Pastikan akun SendWia dan portofolio bisnis Meta nomor itu memang atas nama usaha yang menaungi Clorismen. Aturan SendWia: satu akun untuk satu bisnis.
2. Ganti nama tampilan di Meta menjadi **Clorismen** (ditinjau Meta), lalu foto profil, deskripsi, dan website clorismen.co.id.
3. Isi saldo SendWia.

**Dikerjakan Claude, masing-masing setelah disetujui:**
1. Siapkan ruang disk di server sebelum memperbarui mesin.
2. Lepas nomor dari CRM ChatGerCep: matikan sapaan otomatis dan follow-up, lalu Putuskan.

Akibat langkah terakhir: CRM dan follow-up WhatsApp resmi milik ChatGerCep **berhenti** sampai ada nomor lain. Email pengingat bayar tetap jalan. Ke-12 template lama menyebut "tim ChatGerCep", jadi tidak dipakai untuk Clorismen.

## Tahap 1: API di ChatGerCep (repo ini)

| Endpoint | Guna |
|---|---|
| `PUT /api/v1/nomor/{id}/jalur` | Tambah pilihan `{jalur: "resmi", penyedia: "sendwia", api_key}`. Webhook SendWia dipasang otomatis |
| `GET /api/v1/nomor/{id}/jalur` | Tambah `kuota_gratis: {terpakai, batas, mode}` |
| `POST/GET /api/v1/nomor/{id}/templat-wa` | Sudah ada untuk Meta; dibuat jalan juga untuk SendWia, termasuk tombol URL |
| `POST /api/v1/pesan` | Tambah `templat: {nama, variabel[], tombol?}`. Wajib `Idempotency-Key`, jadi satu pesanan tidak mendapat dua pesan |
| Webhook `pesan.status` | Tambah `biaya`, dan `nomor_id` di setiap event chat |

Isi pekerjaannya:
- Logika SendWia di `crm-wa.ts` (satu nomor, khusus admin) dipisah menjadi modul yang melayani banyak nomor. CRM ChatGerCep tetap memakai modul yang sama.
- **Penghitung jatah gratis** per nomor per bulan. Pindah ke tautan mulai 900 balasan, atau seketika bila SendWia mengembalikan biaya > 0. Kembali otomatis di awal bulan.
- Izin fitur hanya bisa dibuka peran **developer**.
- Pengaman yang sudah ada ikut berlaku: STOP, batas & anggaran harian, berhenti sendiri bila banyak yang gagal.
- Dokumentasi di /docs/api dan uji otomatis dengan SendWia tiruan.

## Tahap 2: perbarui mesin Clorismen

1. Backup database mesin.
2. Rilis image `mesin-v*`, lalu perbarui lewat Coolify.
3. Pastikan nomor QR "clorismen cs" tersambung lagi sendiri.
4. Tambah nomor resmi sebagai nomor baru yang memakai pengetahuan "clorismen cs".

Kalau bermasalah: kembali ke image lama dan database backup.

## Tahap 3: Panel Clorismen (Laravel)

- `MetaWhatsAppService::sendTemplate` diarahkan ke API ChatGerCep. Titik pemanggilnya (bayar, resi) tidak berubah.
- Pesan akun Member Area memakai tautan masuk / buat password.
- `RetentionAutomationService` (belum bayar, H+30, H+45) dipindah dari nomor QR ke template resmi.
- Balasan panel dikirim dari nomor yang sama dengan nomor tempat pembeli chat.

Perlu dicek dulu: lokasi repo panel dan cara deploy-nya di Coolify.

## Template

| Kejadian | Kategori | Isi |
|---|---|---|
| Lunas | Utility | Halo {{nama}}, terima kasih sudah membeli {{produk}} di Clorismen. Pesanan {{nomor}} sedang kami siapkan. Ada yang mau ditanyakan? Balas pesan ini ya. |
| Dikirim | Utility | Halo {{nama}}, pesanan {{nomor}} sudah dikirim lewat {{kurir}} dengan nomor resi {{resi}}. Pantau perjalanannya lewat tombol di bawah. |
| Belum selesai | Utility | Halo {{nama}}, pesanan {{produk}} Anda belum selesai. Kalau masih mau, lanjutkan lewat tombol di bawah. Kalau tidak jadi, abaikan saja pesan ini. |
| Sekitar 30 hari | Marketing | Halo {{nama}}, {{produk}} Anda sudah sekitar sebulan. Kalau mulai menipis dan mau pesan lagi, balas pesan ini, kami bantu. |

Kata seperti "gagal bayar", "tagihan", dan "tunggakan" dihindari di nama maupun isi, karena filter SendWia membacanya sebagai penagihan utang.

## Biaya (harga SendWia, sudah PPN)

- Info pesanan: Rp397 per pesan. Promosi: Rp666 per pesan.
- Balasan: gratis 1.000 per nomor per bulan, sisanya hangus. Satu pembeli dibalas ±5 kali = ±200 pembeli per bulan.
- Contoh 100 pembeli (terima kasih + resi): 200 × Rp397 = **Rp79.400**.

## Tahap 4: tes, lalu nyalakan

1. Pesanan percobaan dengan nomor pemilik. Lolos bila: pesan sampai satu kali, AI membalas dengan biaya Rp0, chat muncul di panel, admin bisa ambil alih, STOP dihormati.
2. Paksa jatah habis (batas diturunkan sementara), pastikan tautan pindah nomor bekerja.
3. Nyalakan berurutan: terima kasih, resi, belum selesai, lalu ajakan beli lagi.

## Di luar rencana ini

Pembeli Shopee dan TikTok Shop: nomornya hampir semua disensor dan tetap dilayani lewat chat di aplikasinya.
