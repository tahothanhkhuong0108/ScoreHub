# ScoreHub — Hệ thống Nhận diện & Đối chiếu Bảng điểm AI

ScoreHub ứng dụng trí tuệ nhân tạo (**100% OCR AI cục bộ miễn phí qua ONNX Runtime**, gồm tổ hợp `PP-OCRv5 Server`, `PP-OCRv6 Medium/Small`, `MNIST-12`) giúp giáo viên và nhà trường:
- **Nhập điểm tự động từ ảnh** vào bảng điểm trống (chỉ lấy cột khớp với Excel & hàng/ô có điểm, ô trống giữ nguyên; trường hợp **1 ô có 2 con điểm** như `4,2` và `7,5` sẽ tự động lấy điểm cao hơn) và hỗ trợ **Đối chiếu điểm** khi cần rà soát.
- **Chuẩn hóa bảng điểm chính thức**: Chỉ bắt buộc 2 cột **`STT *`** và **`Mã học sinh *`**, tự động có cột **`Email`** mặc định (không bắt buộc), hỗ trợ cả điểm số (`0–10`) lẫn điểm nhận xét (`Đ` / `CĐ`).
- **Biểu đồ thông minh**, **Xác nhận lưu bảng điểm** kèm **Gửi email tự động qua Google SMTP** cho học sinh dưới 5 điểm và **Xuất Excel hoàn chỉnh**.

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

## 3. Dữ liệu MongoDB, Reset sạch trên máy khác & Bộ mẫu chính thức

### 3.1. Reset sạch toàn bộ dữ liệu cũ & đẩy 3 lớp chính thức lên máy mới / máy khác

Khi chuyển sang máy khác hoặc muốn **xóa toàn bộ dữ liệu lớp cũ** để tránh gây lỗi và nạp lại sạch **3 lớp chính thức có ảnh** (`Lớp 6/5 - Toán`, `Lớp 6/6 - Toán`, `Lớp 8/4 - Toán` — điểm trống 100%, có sẵn cột `Email` mặc định):

```powershell
# Cách 1 (Khuyên dùng — khôi phục nguyên trạng 2 tài khoản + 3 lớp chính thức sạch từ backup):
npm run db:restore

# Cách 2 (Chủ động xóa sạch mọi lớp cũ, dọn storage rác & nạp lại 3 lớp chính thức từ file Excel gốc):
npm run db:reset-official
```

> **Lưu ý khi dùng `npm run db:reset-official` & `npm run db:export` trên máy khác:**
> 1. `db:reset-official` **giữ nguyên toàn bộ tài khoản (`users`) và cấu hình SMTP/mật khẩu** trên máy hiện tại (nếu máy mới chưa có tài khoản nào, hãy chạy `npm run db:restore` trước 1 lần để có sẵn 2 tài khoản `admin` & `lephuong2026`, rồi mới chạy `npm run db:reset-official`).
> 2. **Bảo mật SMTP:** Lệnh `npm run db:export` tự động **xóa sạch `smtpEmail`, `smtpAppPassword`, `smtpSenderName`, `geminiKey`** trước khi ghi vào `backend/db-backup/scorehub-db.ejson` để không bao giờ đẩy thông tin email cá nhân lên GitHub. Khi sang máy mới, bạn chỉ cần vào **Cài đặt → Email & Google SMTP** trên web để nhập lại Gmail & App Password của bạn.
> 3. `db:reset-official` tự động xóa toàn bộ lớp/điểm/ảnh cũ, drop collection thừa `class_versions`, dọn sạch `backend/storage/{uploads,derived}`, làm mới `backend/data/Mẫu import web/` và nạp sạch 3 lớp chính thức trống điểm.
> 4. Nếu muốn chỉ định tài khoản nhận lớp khác mặc định (`lephuong2026`):
>    ```powershell
>    npm run db:reset-official -- --username ten_tai_khoan
>    ```
> 5. Sau khi reset xong, nếu muốn đóng gói lại bản sao lưu sạch (đã lọc bỏ SMTP) vào `backend/db-backup/` để chuyển sang máy tiếp theo, chạy:
>    ```powershell
>    npm run db:export
>    ```

### 3.2. Bộ mẫu chính thức đi kèm (`backend/data/Mẫu import web/`)

- Gồm **3 bộ dữ liệu chính thức có ảnh** (`Lớp 6_5 - Toán`, `Lớp 6_6 - Toán`, `Lớp 8_4 - Toán`) — mỗi thư mục chứa file Excel chuẩn (chỉ đánh dấu `*` đỏ ở `STT` và `Mã học sinh`, có cột `Email` mặc định, toàn bộ ô điểm trống) cùng các ảnh chụp sổ điểm tương ứng để kiểm thử nhập điểm OCR.
- Tải file mẫu Excel trống ngay trên web tại endpoint `/api/templates/class-excel`.

### 3.3. Tầng 2 AI Thị giác Local — Ollama + `qwen2.5vl:3b` (100% miễn phí, tùy chọn)

ScoreHub hỗ trợ tự động kết hợp **Ollama + `qwen2.5vl:3b`** (chạy offline trên máy, không cần API key) để kiểm tra lại các ô điểm viết tay chưa chắc chắn từ Tầng 1 (`PP-OCRv6`), kèm cập nhật `%` tiến trình trực tiếp trên giao diện. Khi chạy `npm start` trong `backend`, hệ thống sẽ **tự động kiểm tra MongoDB và tự động bật Ollama** (nếu đã cài); nếu máy chưa cài Ollama, hệ thống tự động chạy bằng Tầng 1 bình thường.

```powershell
# 1. Cài Ollama cho Windows (tải tại https://ollama.com/download/windows)
#    (Nếu muốn tiết kiệm ổ C, chuyển thư mục app sang D:\Ollama\app và đặt thư mục model sang ổ D:)
[Environment]::SetEnvironmentVariable("OLLAMA_MODELS", "D:\Ollama\models", "User")

# 2. Tải model thị giác Qwen2.5-VL-3B (~3.2 GB) 1 lần duy nhất
ollama serve
ollama pull qwen2.5vl:3b

# 3. Từ lần sau chỉ cần mở MongoDB (nếu chưa chạy: net start MongoDB bằng Admin) rồi chạy:
cd backend
npm start
```

*(Tùy chỉnh qua biến môi trường trong `backend/.env` nếu cần: `OLLAMA_URL=http://127.0.0.1:11434`, `OLLAMA_VISION_MODEL=qwen2.5vl:3b`, hoặc `DISABLE_OLLAMA_VISION=1` để tắt tạm thời.)*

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
| `npm run db:reset-official` | Xóa sạch dữ liệu lớp cũ, giữ nguyên tài khoản & nạp lại 3 lớp chính thức trống điểm |
| `npm run db:export` | Đóng gói lại dữ liệu MongoDB hiện tại vào `backend/db-backup/` |
| `npm run ocr:setup` | Cài lại Python `.venv` và tải model OCR offline |
