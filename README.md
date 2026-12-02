# ScoreHub — Hệ thống Nhận diện & Đối chiếu Bảng điểm AI

ScoreHub ứng dụng trí tuệ nhân tạo (OCR cục bộ tốc độ cao) giúp giáo viên và nhà trường:
- **Nhập điểm tự động từ ảnh** cho bảng Excel trống hoặc **Đối chiếu bảng điểm viết tay & Excel** đồng bộ mọi cột (`STT`, `Mã học sinh`, `Họ và tên`, `Ngày sinh`, các cột điểm).
- **Gợi ý sửa nhanh (`Ảnh: ...`)** cho mọi ô lệch, bổ sung tự động cột/hàng còn thiếu, xem **ảnh bằng chứng cắt sát từng hàng** & chế độ **Song song**.
- **Biểu đồ thông minh** phân tích phổ điểm (`< 5`, `5 – < 8`, `≥ 8`) và **Xuất Excel 1 bản điện tử hoàn chỉnh**.

---

## 1. Cài đặt TỪ CON SỐ 0 trên máy Windows trắng hoàn toàn (1 lệnh duy nhất!)

Nếu máy mới **chưa cài bất cứ thứ gì** (chưa có Git, Node.js, Python, MongoDB, Tailscale):

1. Mở **PowerShell** bằng quyền **Run as Administrator** (chuột phải biểu tượng Windows → *Terminal (Admin)* hoặc tìm *PowerShell* → *Run as administrator*).
2. Chạy đúng **1 lệnh duy nhất** sau:
```powershell
irm https://raw.githubusercontent.com/tahothanhkhuong0108/ScoreHub/main/scripts/install-from-scratch.ps1 | iex
```

Script sẽ **tự động làm toàn bộ từ A → Z**:
- Tự cài **Git**, **Node.js LTS**, **Python 3.11**, **MongoDB Community Server** (qua `winget`) và bật dịch vụ MongoDB.
- Tự `git clone` mã nguồn ScoreHub về máy.
- Tự chạy `npm install` (cả `frontend` và `backend`).
- Tự tạo môi trường Python `.venv`, cài `RapidOCR` / `ONNX` và tải model OCR offline.
- Tự khôi phục toàn bộ **15 collections MongoDB** (gồm sẵn 2 tài khoản, các lớp và toàn bộ file storage).
- Hỏi tự động cài & bật **Tailscale Funnel** cổng `3001` luôn nếu bạn cần nối với Vercel.

Sau khi chạy xong, chỉ cần gõ:
```powershell
cd ScoreHub
npm start
```

---

## 2. Cài đặt nhanh nếu máy đã có sẵn Git / Node / Python / MongoDB

### Cách 1: Tự động bằng `setup-all.ps1` (vẫn tự cài bù phần mềm nào còn thiếu)
```powershell
git clone https://github.com/tahothanhkhuong0108/ScoreHub.git
cd ScoreHub
powershell -ExecutionPolicy Bypass -File .\scripts\setup-all.ps1
npm start
```

### Cách 2: Chạy từng bước thủ công
```powershell
git clone https://github.com/tahothanhkhuong0108/ScoreHub.git
cd ScoreHub

# 1. Cài toàn bộ dependencies cho cả frontend và backend (npm workspaces)
npm install

# 2. Tạo Python .venv, cài RapidOCR/ONNX và tải model OCR offline
npm run ocr:setup

# 3. Khôi phục toàn bộ dữ liệu MongoDB (2 tài khoản + các lớp + storage)
# (Nếu bỏ qua bước này, lần chạy npm start đầu tiên cũng sẽ tự động khôi phục khi DB trống)
npm run db:restore

# 4. Chạy cả Backend (cổng 3001) và Frontend (cổng 5173)
npm start
```

Sau khi chạy xong:
- Giao diện Web local: **http://127.0.0.1:5173**
- Backend API: **http://127.0.0.1:3001**
- Cấu hình sẵn trong `backend/.env` (`PORT=3001`, `MONGODB_URI=mongodb://127.0.0.1:27017/scorehub`).

---

## 3. Dữ liệu MongoDB & Bộ test mẫu đi kèm

- **Bản sao lưu đầy đủ MongoDB (`backend/db-backup/`)**:
  - Đã đóng gói toàn bộ collections (`users`, `classes`, `students`, `score_cells`, `pages`, `page_variants`, `ocr_revisions`, `reviews`, `assets`, `class_versions`, `jobs`, `activities`, `import_batches`…) cùng toàn bộ tệp gốc trong `backend/db-backup/files/`.
  - Khôi phục lại bất cứ lúc nào: `npm run db:restore`
  - Xuất bản sao lưu mới từ MongoDB hiện tại: `npm run db:export`
- **Bộ test mẫu (`backend/data/Mẫu import web/`)**:
  - Gồm 5 bộ dữ liệu chuẩn (`Lớp 1_6` → `Lớp 5_6`) gồm file Excel + ảnh chụp đã căn chuẩn ngang.
  - Xem kịch bản kiểm thử chi tiết từng lớp tại `DEMO_TEST_SCENARIOS.md`.

---

## 4. Cài đặt & bật Tailscale Funnel (tự động nối máy với Vercel)

Nếu bạn muốn web deploy trên **Vercel** gọi API trực tiếp về máy tính này qua HTTPS mà không cần mở port router:

### Cách tự động bằng 1 lệnh (Windows)
```powershell
# Tự tải cài Tailscale (qua winget) -> đăng nhập -> bật Funnel cổng 3001 -> cập nhật frontend/vercel.json
powershell -ExecutionPolicy Bypass -File .\scripts\setup-tailscale.ps1 -UpdateVercel
```
Sau đó deploy lại frontend lên Vercel (nếu đổi máy mới có tên miền `.ts.net` mới):
```powershell
cd frontend
npx vercel --prod --yes
```

### Cách cài thủ công (nếu máy không có `winget`)
1. Tải và cài đặt Tailscale cho Windows tại: **https://tailscale.com/download/windows**
2. Đăng nhập tài khoản Tailscale trên app (biểu tượng ở khay hệ thống).
3. Mở PowerShell chạy lệnh mở HTTPS công khai cho backend cổng `3001`:
   ```powershell
   tailscale funnel --bg 3001
   ```
   *(Lần đầu dùng Funnel, Tailscale sẽ hiện 1 đường dẫn trang Admin — mở link đó và bấm **Enable Funnel**, sau đó chạy lại lệnh trên.)*
4. Xem đường dẫn HTTPS của máy bằng lệnh:
   ```powershell
   tailscale funnel status
   ```
5. Thay URL `https://<ten-may>.ts.net/api/:path*` vào `frontend/vercel.json` rồi chạy `cd frontend; npx vercel --prod --yes`.

---

## 5. Các lệnh hữu ích khác

| Lệnh | Công dụng |
|---|---|
| `npm start` | Chạy đồng thời Backend (`:3001`) và Frontend (`:5173`) |
| `npm start --workspace backend` | Chỉ chạy Backend API (`:3001`) |
| `npm run build` | Build cả Frontend và Backend |
| `npm run db:restore` | Khôi phục lại toàn bộ MongoDB từ `backend/db-backup/` |
| `npm run db:export` | Đóng gói lại dữ liệu MongoDB hiện tại vào `backend/db-backup/` |
| `npm run ocr:setup` | Cài lại Python `.venv` và tải model OCR offline |
