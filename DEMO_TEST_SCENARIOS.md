# Báo cáo Kịch bản Demo & Kiểm thử Web ScoreHub

- **URL production**: https://scorehub-app.vercel.app
- **Tài khoản dùng chung 1 workspace**:
  - `admin` (**Quản trị viên**): Tạo lớp từ Excel / ảnh, chỉnh sửa cấu trúc lớp, xóa/lưu trữ lớp.
  - `lephuong2026` (**Giáo viên — Lê Phương**): Xem toàn bộ lớp do `admin` tạo, thực hiện **Nhập điểm từ ảnh**, **Đối chiếu điểm**, kiểm duyệt tick tròn `✓`, bổ sung cột/hàng còn thiếu và xuất Excel.
- **Thư mục dữ liệu mẫu**: `backend\data\Mẫu import web` (gồm 5 thư mục tương ứng 5 lớp `Lớp 1_6` → `Lớp 5_6`; toàn bộ ảnh đã xoay chuẩn nằm ngang, file Excel đã đánh dấu `*` đỏ ở các cột bắt buộc).

---

## 1. Danh sách 5 lớp Demo đã tạo sẵn trên Web

| Lớp trên web | Thư mục dữ liệu mẫu | Trạng thái hiện tại trên web | Dữ liệu & Tình huống demo |
|---|---|---|---|
| **Lớp 1/6** | `backend\data\Mẫu import web\Lớp 1_6` (`Lop_1_6.xlsx`, `trang_1_scan.jpg`, `trang_2_scan.jpg`) | **Đã đối chiếu sẵn** (`64` khớp · `2` không khớp · `18` cần kiểm tra) | **Đối chiếu 2 mặt (28 SV, 3 cột điểm)**. Cố tình sửa lệch 2 ô điểm trên Excel (`3120230201` Điểm TP 1: `6.4` thay vì `7.4`; `3120230202` Điểm TP 2: `8.6` thay vì `9.6`) để demo tô đỏ, nút gợi ý **`Ảnh: 7.4`** / **`Ảnh: 9.6`**, dấu tick tròn và ảnh bằng chứng ngang. |
| **Lớp 2/6** | `backend\data\Mẫu import web\Lớp 2_6` (`Lop_2_6.xlsx`, `trang_1_scan.jpg`, `trang_2_scan.jpg`) | **Đã nhập điểm sẵn** (`63` ô đã tự điền chờ đối chiếu · `21` cần kiểm tra) | **Nhập điểm từ ảnh 2 mặt (28 SV, 3 cột điểm ban đầu bỏ trống hoàn toàn)**. Giáo viên `lephuong2026` đã chạy **Nhập điểm** bằng 2 ảnh scan để hệ thống tự điền điểm vào ô trống. |
| **Lớp 3/6** | `backend\data\Mẫu import web\Lớp 3_6` (`Lop_3_6.xlsx`, `anh_test_chi_phuong.jpg`) | **Chưa đối chiếu** *(sẵn sàng test trực tiếp)* | **Đối chiếu THPT Học kỳ (44 HS, 7 cột điểm — 2 cột `ĐĐGtx 1, 2` có điểm, 5 cột sau trống)**. Dùng để tự bấm **Đối chiếu điểm** trực tiếp khi demo. |
| **Lớp 4/6** | `backend\data\Mẫu import web\Lớp 4_6` (`Lop_4_6.xlsx`, `anh_test_5_1.jpg`) | **Chưa đối chiếu** *(sẵn sàng test trực tiếp)* | **Thiếu 2 cột điểm** (Excel chỉ có 8/10 cột điểm, cố tình thiếu `ĐTB mcn` và `Đánh giá lại`). Dùng để demo báo lỗi rõ từng cột thiếu + hiện dải vàng **Gợi ý bổ sung 2 cột** + bấm **Chấp nhận tất cả** để thêm cột rồi đối chiếu lại. |
| **Lớp 5/6** | `backend\data\Mẫu import web\Lớp 5_6` (`Lop_5_6.xlsx`, `anh_test_scan_6.jpg`) | **Đã đối chiếu sẵn** (`127` khớp · `4` không khớp · `59` cần kiểm tra · `1` gợi ý bổ sung học sinh) | **Đối chiếu THPT Cả năm + Thiếu học sinh + Lệch điểm (19/20 HS, 10 cột điểm)**. Cố tình xóa `HS1001` khỏi Excel và sửa lệch 2 ô điểm (`HS1002` ĐĐGtx 1: `5.8` vs `6.8`, `HS1003` ĐĐGgk: `7.8` vs `8.8`). |

---

## 2. Kịch bản thao tác Demo & Test chi tiết (bằng tài khoản `lephuong2026`)

### Kịch bản 1 — Xem kết quả Đối chiếu 2 mặt, gợi ý điểm lệch & ảnh bằng chứng (`Lớp 1/6`)
1. Đăng nhập `lephuong2026` → vào **Quản lý điểm theo lớp** → mở **Lớp 1/6**.
2. Quan sát bảng điểm đồng bộ màu nền cả ô (xanh = khớp, vàng = cần kiểm tra, đỏ = không khớp) trên cả cột thông tin (`MSSV`, `Họ và tên lót`, `Tên`, `Ngày sinh`, `Lớp SH`, `Số tờ`) lẫn cột điểm.
3. Tại hàng 1 (`3120230201`), ô **Điểm TP 1** đang báo đỏ `6.4` kèm nút gợi ý **`Ảnh: 7.4`**:
   - Click vào hàng 1 để mở dải **ảnh bằng chứng nằm ngang** phóng to ngay bên dưới, xác nhận chữ viết tay là `7,4`.
   - Bấm nút **`Ảnh: 7.4`** để cập nhật nhanh về `7.4`, hoặc bấm nút tick tròn **`✓`** nếu xác nhận số trên bảng đúng, hoặc click trực tiếp vào ô để gõ sửa tay.
4. Bấm **Song song** để mở ảnh gốc bên phải cạnh bảng điểm.

### Kịch bản 2 — Kiểm tra Nhập điểm từ ảnh cho lớp trống điểm (`Lớp 2/6`)
1. Mở **Lớp 2/6** (ban đầu 3 cột điểm hoàn toàn trống, giáo viên đã chạy **Xử lý bảng điểm → Nhập điểm** với `trang_1_scan.jpg` + `trang_2_scan.jpg`).
2. Quan sát các ô đã được tự động điền điểm (góc trên phải có tam giác xanh báo điểm nhập từ ảnh chờ đối chiếu) và các ô vàng có nút tick tròn `✓`.
3. Thử sửa tay 1 ô điểm (ví dụ đổi `7.4` thành `5`) rồi bấm **Xử lý bảng điểm → Nhập điểm** tải lại `Lớp 2_6\trang_1_scan.jpg` → kiểm tra hệ thống **không ghi đè `5`** mà báo đỏ kèm nút **`Ảnh: 7.4`** ngay trong ô.
4. Bấm **Xác nhận tất cả** để xác nhận nhanh các ô vàng/đỏ.

### Kịch bản 3 — Test trực tiếp Đối chiếu bảng THPT Học kỳ (`Lớp 3/6`)
1. Mở **Lớp 3/6** (đang ở trạng thái **Chưa đối chiếu**).
2. Bấm **Xử lý bảng điểm → Đối chiếu điểm** → chọn ảnh `backend\data\Mẫu import web\Lớp 3_6\anh_test_chi_phuong.jpg` → bấm **Đối chiếu với ảnh**.
3. Quan sát thanh tiến trình realtime `%` (có nút **Hủy** nếu muốn dừng ngang).
4. Sau ~20 giây, kiểm tra 2 cột `ĐĐGtx 1`, `ĐĐGtx 2` cùng các cột `STT`, `Mã học sinh`, `Họ và tên học sinh`, `Ngày sinh` được đối chiếu đầy đủ dù 5 cột điểm sau đang bỏ trống.

### Kịch bản 4 — Test phát hiện Thiếu cột & Gợi ý thêm cột tự động (`Lớp 4/6`)
1. Mở **Lớp 4/6** (đang có 8/10 cột điểm, thiếu `ĐTB mcn` và `Đánh giá lại`).
2. Bấm **Xử lý bảng điểm → Đối chiếu điểm** → chọn ảnh `backend\data\Mẫu import web\Lớp 4_6\anh_test_5_1.jpg`.
3. **Kết quả kỳ vọng**:
   - Thông báo lỗi nêu rõ: `Lệch cột điểm — Thiếu trên bảng điện tử (đã tạo gợi ý thêm cột bên dưới): ĐTB cả năm, Đánh giá lại`.
   - Ngay phía dưới xuất hiện dải vàng **Gợi ý bổ sung từ ảnh đối chiếu (2 cột)**.
4. Bấm **Chấp nhận tất cả** (hoặc tick từng cột) để thêm đủ 2 cột còn thiếu vào bảng điện tử.
5. Chạy lại **Đối chiếu điểm** với `anh_test_5_1.jpg` → đối chiếu thành công toàn bộ 10 cột điểm.

### Kịch bản 5 — Test Đối chiếu Cả năm + Phát hiện thiếu học sinh (`Lớp 5/6`)
1. Mở **Lớp 5/6** (đã đối chiếu sẵn với `anh_test_scan_6.jpg`).
2. Quan sát dải vàng phía trên bảng: **Gợi ý bổ sung từ ảnh đối chiếu (1 hàng)** phát hiện thiếu học sinh **`HS1001`**.
3. Bấm nút **`✓`** (hoặc **Chấp nhận tất cả**) → học sinh `HS1001` kèm điểm số được chèn ngay vào lớp.
4. Kiểm tra các ô đỏ (`HS1002` ĐĐGtx 1 `5.8` vs **`Ảnh: 6.8`**, `HS1003` ĐĐGgk `7.8` vs **`Ảnh: 8.8`**) và xác nhận bằng nút **`Ảnh: ...`** hoặc dấu tick tròn **`✓`**.

---

## 3. Kịch bản kiểm tra bổ sung (Admin & Quy định chặt)

1. **File Excel mẫu có dấu `*` đỏ**: Đăng nhập `admin` → **Tạo lớp → Tạo lớp từ Excel → Tải Excel mẫu** (`Bang_Diem_Mau.xlsx`) → kiểm tra các cột bắt buộc (`STT *`, `Mã học sinh *`, `Ngày sinh *`, các cột điểm `*`) được tô dấu `*` đỏ.
2. **Chặn file Excel thiếu trường bắt buộc**: Xóa cột `Ngày sinh` hoặc xóa cả `STT` & `Mã học sinh` rồi tải lên → hệ thống từ chối (`400`) và báo rõ cột nào bị thiếu.
3. **Nút Hủy chống nghẽn**: Trong lúc đang chạy đối chiếu, bấm nút **Hủy** trên thanh tiến trình → dừng ngay lập tức và mở khóa lại nút **Xử lý bảng điểm**.
4. **Xuất Excel & Phiên bản**: Bấm **Xuất Excel** để tải bảng điểm đã đối chiếu; mở tab **Phiên bản** kiểm tra luôn chỉ giữ 1 **Phiên bản mới nhất** duy nhất.
