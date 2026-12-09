# Katalog Pintar: materi brosur/video/PDF, sapaan lead iklan, notifikasi prospek Telegram

Diminta 2026-12-05. Untuk **pengguna biasa berbayar** yang diizinkan staf ChatGerCep (admin/developer) per nomor (sejak 2026-12-09; awalnya per akun). Bukan
bagian Developer API. Informasi Usaha tetap wajib diisi pengguna (tanpa itu AI tetap diam seperti sekarang).

## 1. Izin per nomor (2026-12-09; awalnya per akun)
- `numbers.katalog_pintar boolean DEFAULT false`, diubah staf (admin/developer) di Admin › Pengguna › [akun] › Pengaturan:
  kartu "Katalog Pintar" berisi sakelar untuk tiap nomor akun itu. `users.katalog_pintar` lama tidak dipakai lagi; saat
  kolom baru dibuat, semua nomor akun yang sudah diizinkan ikut diizinkan.
- Nomor boleh dipakai = pemiliknya staf, ATAU (`numbers.katalog_pintar` dan akun berbayar). Izin aktif tapi paket habis
  = terkunci, data tetap. Telegram & pengumuman fitur berlaku untuk akun yang punya minimal satu nomor diizinkan;
  laporan prospek hanya dari nomor yang diizinkan.
- Tanpa izin: katalog biasa (foto + harga) tetap jalan seperti sekarang.

## 2. Materi per item katalog (brosur, lokasi, skema cicilan, video ke lokasi, ...)
- Tabel `produk_materi`: `produk_id`, `number_id`, `topik` (≤60, mis. "Brosur", "Lokasi"), `teks` (≤1000, jawaban
  dari pemilik, jadi keterangan media), berkas opsional (`jenis` gambar/video/dokumen, `mime`, `nama_berkas`, `ukuran`,
  `berkas bytea`), `urutan`, `dikirim_n`.
- Batas: 8 materi per item; gambar ≤5 MB (diperkecil di browser), video MP4 ≤16 MB, PDF ≤10 MB; total berkas
  ≤300 MB per nomor. Jenis dicek dari isi berkas (magic bytes), bukan nama.
- Berkas hanya dibaca saat dikirim / dipratinjau (daftar untuk AI tanpa kolom berkas).

## 3. AI mengirim materi
- Blok katalog untuk AI menambah baris per materi di bawah itemnya: `[M12] Lokasi (video) — <teks dipotong 200>`.
- Tag tetap satu: `<kirim_produk>M12</kirim_produk>` (boleh campur `P` dan `M`, maks 3 materi per balasan).
- Dikirim setelah jawaban AI: gambar/video dengan teks materi sebagai keterangan, PDF sebagai dokumen bernama sesuai
  topik + item. Teks materi tanpa berkas dikirim sebagai pesan teks.
- Anti-dobel: materi yang sama tidak dikirim ulang ke chat yang sama dalam 7 hari (tercatat di histori, AI diberi tahu).
- Materi terkirim = minat minimal hangat (sama seperti foto katalog sekarang).

## 4. Sapaan lead iklan (pesan pertama)
- Pengaturan per nomor (tab Katalog): aktif, cakupan (`iklan` = hanya chat dari iklan Click-to-WhatsApp Meta /
  `semua` = semua chat baru), teks sapaan custom, daftar pilihan item katalog bernomor (opsional), lampiran sampai 3
  materi.
- Deteksi iklan: Baileys `contextInfo.externalAdReply` / `conversionSource`; Cloud API `referral`. Judul & tautan iklan
  disimpan di `percakapan.iklan` (jsonb) dan ikut di notifikasi.
- Hanya pesan pertama chat yang belum pernah ada. Sapaan MENGGANTIKAN balasan AI untuk pesan itu (tanpa panggilan AI,
  tidak memotong kuota); pesan berikutnya dijawab AI seperti biasa dan AI membaca sapaan + pilihan dari histori.
- Ritme manusia (tunggu, mengetik), dibatalkan bila pemilik membalas lebih dulu.

## 5. Notifikasi prospek ke Telegram
- Satu bot Telegram ChatGerCep (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` di .env). Webhook `/api/telegram/webhook`
  dengan secret token; didaftarkan otomatis saat app menyala.
- Menyambung: tombol "Sambungkan Telegram" → `t.me/<bot>?start=<kode sekali pakai>` → tekan Start → tersambung
  (dasbor memantau sampai tersambung). `/stop` di Telegram atau tombol Putuskan di dasbor.
- `users.tg_chat_id`, `tg_nama`, `tg_kode`, `tg_kode_sampai`, `notif_prospek` (0 mati, 1 hangat+panas, 2 panas saja).
- Dipicu saat minat sebuah chat NAIK ke tingkat yang dipilih; satu notifikasi per chat per tingkat
  (`percakapan.notif_minat`). Isi: tingkat, nama & nomor, sumber (iklan + judul), nomor CS, 4 pesan terakhir,
  tautan wa.me & dasbor. Tanpa panggilan AI tambahan. Tidak menyentuh WhatsApp sama sekali.

## 6. Lain-lain
- Uji bot menampilkan kartu materi (gambar/video/PDF).
- Jalur resmi (Cloud API) mendapat `kirimVideo`.
- `proxyClientMaxBodySize` dinaikkan ke 20mb untuk unggahan video.
- Entri FITUR_BARU + tur sorotan, hanya untuk akun yang diizinkan.
