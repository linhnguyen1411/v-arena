export const AUDIT_ACTION_LABELS: Record<string, string> = {
  super_login: 'Super Admin đăng nhập',
  super_create_club: 'Super Admin tạo CLB',
  super_update_club: 'Super Admin sửa thông tin CLB',
  super_update_club_credentials: 'Super Admin đổi tài khoản CLB',
  super_delete_club: 'Super Admin xóa CLB',
  super_delete_tournament: 'Super Admin xóa giải đấu',
  super_view_club: 'Super Admin xem CLB',
  super_impersonate_club: 'Super Admin vào CLB',
  club_update_settings: 'Cập nhật thông tin CLB',
  club_update_admin_credentials: 'Đổi tài khoản Admin',
  club_create_transaction: 'Thêm giao dịch quỹ',
  club_update_transaction: 'Sửa giao dịch quỹ',
  club_delete_transaction: 'Xóa giao dịch quỹ',
  club_delete_match: 'Xóa trận đấu',
  club_delete_member: 'Xóa thành viên',
  club_delete_tournament: 'Xóa giải đấu',
  club_create_join_token: 'Tạo mã QR vào nhanh',
  club_revoke_join_token: 'Thu hồi mã QR vào nhanh',
};

export function getAuditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] || action;
}
