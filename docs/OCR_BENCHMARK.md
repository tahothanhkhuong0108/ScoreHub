# Đo OCR local trên máy hiện tại

Model: PP-OCRv5 mobile English / RapidOCR 3.10.0 / ONNX Runtime CPU, 2 threads.

Mẫu chẩn đoán gồm 3 trang vật lý từ 3 bộ dữ liệu; nhãn được đọc thủ công từ ảnh. Chỉ chọn một phiên bản ảnh cho mỗi trang. Hai ô khó xác định/gạch sửa được loại khỏi nhãn. Không dùng Excel hay nhãn làm đầu vào OCR.

| Bộ dữ liệu | Ô đúng / ô có nhãn | Mã học sinh đúng | Thời gian cả trang | RSS đỉnh |
| --- | ---: | ---: | ---: | ---: |
| BANGDIEM/form_1 | 17/29 | 2/10 | 5.25 s | 100.5 MiB |
| DIEMMOI/page_1 | 17/20 | 10/10 | 3.43 s | 141.5 MiB |
| THPT/page_6 | 35/35 | 4/4 | 5.28 s | 142.6 MiB |

Đúng ở mức ô: **69/84 (82.1%)**. Ô chưa đọc được: 12. Đúng đồng thời điểm và mã học sinh đủ tin cậy để tự ghép: 54/84.

Trong 41 ô có giá trị hợp lệ và confidence ≥ 0,90, có 41 ô đúng theo nhãn. Có 48/84 ô cần người kiểm tra khi tính cả độ chắc chắn của mã học sinh.

Đây là mẫu nhỏ để phát hiện giới hạn, không phải đánh giá đại diện toàn bộ 41 ảnh và không phải các chỉ số nghiên cứu trong PDF. Thời gian trang đầu bao gồm tải model vào RAM. Kết quả cho thấy cần kiểm duyệt ảnh và ghép hàng cho tài liệu khó; confidence của OCR chưa được hiệu chuẩn thành xác suất đúng.

Chạy lại: `npm run benchmark`. Nhãn: `worker/evaluation/labels.json`. Báo cáo chi tiết: `storage/benchmark/report.json`.
