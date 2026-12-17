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

## Tài khoản & mật khẩu

Ứng dụng **không mang sẵn mật khẩu mặc định nào trong mã nguồn**:

- Super Admin bắt buộc lấy từ biến môi trường `SUPER_ADMIN_USERNAME` và `SUPER_ADMIN_PASSWORD` (tối thiểu 12 ký tự, có chữ và số). Backend sẽ dừng ngay khi khởi động nếu thiếu hoặc quá yếu.
- Seed dữ liệu demo chỉ chạy khi đặt `VARENA_DEMO_ADMIN_PASSWORD` và `VARENA_DEMO_VIEW_PASSWORD` (hai mật khẩu phải khác nhau).
- Trang chủ cho phép đăng nhập Admin trực tiếp bằng ID/mật khẩu CLB, hoặc vào CLB bằng mật khẩu xem. Admin CLB có thể tạo QR vào nhanh có thời hạn và thu hồi được; mặc định QR chỉ mở trang CLB và vẫn yêu cầu mật khẩu.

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
    models.py        # SQLAlchemy models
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

## Satellite CMS & Affiliate Hooks

V-ARENA là satellite của CMS chính với service key `varena`: manifest `GET /api/v1/manifest`, health `GET /api/v1/health`, analytics `POST /api/v1/analytics/events`, placement `varena:home` / `varena:tool-result`, click qua `/api/v1/affiliate/click`. Toàn bộ tài liệu API, biến môi trường, bảo mật, phân tách dữ liệu test/demo và handoff report ở [docs/SATELLITE-CMS.md](docs/SATELLITE-CMS.md).

Chạy kiểm thử contract backend:

```bash
cd backend && .venv/Scripts/python.exe -m unittest tests.test_satellite
```
