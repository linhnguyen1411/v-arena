# V-ARENA — Quản lý CLB cầu lông

Ứng dụng quản lý câu lạc bộ cầu lông: ghi nhanh trận đấu 1-1 / 2-2, tự động trích quỹ thua, bảng vinh danh, sổ quỹ thu chi và giải đấu chia bảng / loại trực tiếp.

- **Frontend:** React 19 + Vite + Tailwind CSS 4
- **Backend:** Python FastAPI + SQLAlchemy
- **Database:** SQLite (tự tạo bảng và seed dữ liệu mẫu khi chạy lần đầu)

## Chạy nhanh

```bash
npm run setup   # tạo venv Python, cài dependencies, seed dữ liệu mẫu
npm run dev     # chạy FastAPI (8000) + Vite (5173)
```

Mở http://localhost:5173 — API docs ở http://127.0.0.1:8000/docs. Nếu cổng 5173 đang bận, Vite sẽ tự chuyển sang cổng kế tiếp (ví dụ 5174) và in URL ra terminal.

Nếu đã cài đặt trước đó, chỉ cần `npm run dev`.

## Tài khoản demo

| CLB | Đường dẫn | Admin ID | Mật khẩu Admin | Mật khẩu xem CLB |
| --- | --- | --- | --- | --- |
| V-ARENA Cầu Lông Quận 7 | `/v-arena-quan-7` | `arena` | `arena123` | `xem2026` |
| Cầu Lông Bình Thạnh | `/cau-long-binh-thanh` | `binhthanh` | `bt123` | `xem2026` |
| Cầu Lông Thủ Đức | `/cau-long-thu-duc` | `thuduc` | `td123` | `xem2026` |

Trang chủ cho phép đăng nhập Admin trực tiếp bằng ID/mật khẩu, hoặc vào CLB bằng mật khẩu xem.

## Dữ liệu mẫu

CLB chính có 16 thành viên, 52 trận giao lưu, 6 tháng sổ quỹ và 3 giải đấu:

- **V-ARENA Autumn Cup 2026** — đang diễn ra, chia 2 bảng, đã đấu vòng bảng, còn bán kết/chung kết.
- **V-ARENA Summer Knockout 2026** — đã kết thúc, đủ nhánh tứ kết → bán kết → chung kết.
- **Giải Đôi Nam Nữ V-ARENA 2026** — vòng tròn tính điểm đã kết thúc, có chung kết.

Hai CLB còn lại có dữ liệu nhỏ hơn để kiểm tra chuyển đổi CLB và trạng thái giải đấu đang diễn ra.

## Cấu trúc

```
backend/
  app/
    main.py          # FastAPI app, CORS, SPA fallback
    models.py        # 9 bảng SQLAlchemy
    schemas.py       # Pydantic schema (camelCase cho frontend)
    services.py      # báo cáo quỹ + tính bảng xếp hạng giải
    security.py      # hash mật khẩu, token Admin/View
    seed.py          # dữ liệu demo
    routers/         # clubs, members, matches, finances, tournaments, auth
  requirements.txt
scripts/
  setup.sh
  dev.sh
src/                 # React app
```

## Lệnh hữu ích

```bash
npm run seed       # xoá DB và seed lại dữ liệu mẫu
npm run dev:api    # chỉ chạy backend
npm run dev:web    # chỉ chạy frontend
npm run build      # build frontend vào dist/
npm run lint       # kiểm tra TypeScript
```

Sau khi `npm run build`, chạy `backend/.venv/bin/uvicorn app.main:app --app-dir backend --port 8000` để FastAPI phục vụ luôn `dist/`.

## Ghi chú

- Database nằm ở `backend/varena.db`, được tạo tự động. Xoá file này rồi chạy lại backend để seed mới.
- Token Admin/View được ký HMAC và lưu trong `localStorage`; toàn bộ hệ thống chạy độc lập, không phụ thuộc dịch vụ ngoài.
- Mật khẩu được hash bằng `scrypt` với salt riêng cho từng CLB.
