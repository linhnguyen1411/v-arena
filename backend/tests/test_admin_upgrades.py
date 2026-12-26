"""Regression tests for the club-admin and super-admin management upgrades.

Covers profile/logo updates, admin credentials rotation, club audit logs,
transaction editing (incl. auto-generated match-loss guard), super-admin
direct club editing, platform-wide tournament management and audit filters.
"""

from __future__ import annotations

import uuid

from tests.test_fixes import SUPER_PASS, SUPER_USER, FixBase

TINY_PNG = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)


class ClubAdminUpgradeTests(FixBase):
    def test_01_profile_logo_and_club_audit_log(self):
        club = self.create_club(suffix="prof01")
        club_id = club["club"]["id"]
        headers, _ = self.admin_headers(club)

        status, updated, _ = self.api(
            "PUT",
            f"/api/clubs/{club_id}",
            body={
                "name": "CLB Hồ Sơ Mới",
                "slug": f"clb-ho-so-{uuid.uuid4().hex[:6]}",
                "sport": "Pickleball",
                "region": "Đà Nẵng",
                "location": "Hải Châu",
                "phone": " 0900111222 ",
                "description": "Mô tả mới",
                "logoUrl": TINY_PNG,
                "defaultLossFeePerPlayer": 30000,
                "isPublic": True,
            },
            headers=headers,
        )
        self.assertEqual(status, 200, updated)
        self.assertEqual(updated["name"], "CLB Hồ Sơ Mới")
        self.assertEqual(updated["sport"], "Pickleball")
        self.assertEqual(updated["region"], "Đà Nẵng")
        self.assertEqual(updated["phone"], "0900111222")
        self.assertEqual(updated["logoUrl"], TINY_PNG)
        self.assertEqual(updated["defaultLossFeePerPlayer"], 30000)
        self.assertTrue(updated["isPublic"])

        # Public listing exposes the logo but never admin fields.
        status, clubs, _ = self.api("GET", "/api/clubs")
        self.assertEqual(status, 200)
        target = next(c for c in clubs if c["id"] == club_id)
        self.assertEqual(target["logoUrl"], TINY_PNG)
        self.assertNotIn("adminUsername", target)

        # Invalid logo payloads are rejected with Vietnamese errors.
        for bad_logo in (
            "https://example.com/logo.png",
            "data:text/html;base64,PGgxPkhlbGxvPC9oMT4=",
            "data:image/png;base64,!!!not-base64!!!",
            "data:image/png;base64," + "A" * 700000,
        ):
            status, err, _ = self.api(
                "PUT", f"/api/clubs/{club_id}", body={"logoUrl": bad_logo}, headers=headers
            )
            self.assertEqual(status, 400, err)
            self.assertIn("Logo", err["error"])

        # Negative loss fee is rejected.
        status, err, _ = self.api(
            "PUT",
            f"/api/clubs/{club_id}",
            body={"defaultLossFeePerPlayer": -1},
            headers=headers,
        )
        self.assertEqual(status, 400, err)

        # Audit log records the profile update with changed fields.
        status, logs, _ = self.api(
            "GET", f"/api/clubs/{club_id}/audit-logs", headers=headers
        )
        self.assertEqual(status, 200, logs)
        settings_log = next(l for l in logs if l["action"] == "club_update_settings")
        self.assertEqual(settings_log["role"], "club_admin")
        self.assertIn("logo_url", settings_log["details"])
        self.assertIn("sport", settings_log["details"])

        # Filtering by action works and wrong tokens are refused.
        status, filtered, _ = self.api(
            "GET",
            f"/api/clubs/{club_id}/audit-logs?action=club_update_settings",
            headers=headers,
        )
        self.assertEqual(status, 200)
        self.assertTrue(filtered)
        self.assertTrue(all(l["action"] == "club_update_settings" for l in filtered))

        status, _, _ = self.api("GET", f"/api/clubs/{club_id}/audit-logs")
        self.assertEqual(status, 403)
        status, body, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/verify-view",
            body={"password": "ViewPass!2026"},
        )
        self.assertEqual(status, 200, body)
        status, _, _ = self.api(
            "GET",
            f"/api/clubs/{club_id}/audit-logs",
            headers={"X-View-Token": body["viewToken"]},
        )
        self.assertEqual(status, 403)

    def test_02_admin_credentials_rotation(self):
        suffix = uuid.uuid4().hex[:6]
        club = self.create_club(
            suffix=f"cred{suffix}",
            adminUsername=f"cred_admin_{suffix}",
        )
        club_id = club["club"]["id"]
        headers, _ = self.admin_headers(club)

        status, err, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/admin-credentials",
            body={"currentPassword": "WrongPass!2026", "newPassword": "NewAdminPass!2026"},
            headers=headers,
        )
        self.assertEqual(status, 400, err)
        self.assertIn("hiện tại không đúng", err["error"])

        status, err, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/admin-credentials",
            body={"currentPassword": "AdminPass!2026", "newPassword": "short"},
            headers=headers,
        )
        self.assertEqual(status, 400, err)
        self.assertIn("8 ký tự", err["error"])

        # New admin password must differ from the view password.
        status, err, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/admin-credentials",
            body={"currentPassword": "AdminPass!2026", "newPassword": "ViewPass!2026"},
            headers=headers,
        )
        self.assertEqual(status, 400, err)

        # Submitting no change (same username, empty password) is rejected.
        status, err, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/admin-credentials",
            body={
                "currentPassword": "AdminPass!2026",
                "newUsername": club["club"]["adminUsername"],
            },
            headers=headers,
        )
        self.assertEqual(status, 400, err)

        new_username = f"rotated_{suffix}"
        status, rotated, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/admin-credentials",
            body={
                "currentPassword": "AdminPass!2026",
                "newUsername": new_username,
                "newPassword": "RotatedPass!2026",
            },
            headers=headers,
        )
        self.assertEqual(status, 200, rotated)
        self.assertEqual(rotated["club"]["adminUsername"], new_username)
        self.assertTrue(rotated.get("adminToken"))

        # Old password no longer works; new credentials do.
        status, _, _ = self.api(
            "POST",
            "/api/clubs/login",
            body={"username": new_username, "password": "AdminPass!2026"},
        )
        self.assertEqual(status, 401)
        status, relogin, _ = self.api(
            "POST",
            "/api/clubs/login",
            body={"username": new_username, "password": "RotatedPass!2026"},
        )
        self.assertEqual(status, 200, relogin)
        new_headers = {"X-Club-Token": rotated["adminToken"]}
        status, me, _ = self.api("GET", f"/api/clubs/{club_id}/admin", headers=new_headers)
        self.assertEqual(status, 200, me)

        status, logs, _ = self.api(
            "GET",
            f"/api/clubs/{club_id}/audit-logs?action=club_update_admin_credentials",
            headers=new_headers,
        )
        self.assertEqual(status, 200, logs)
        self.assertEqual(len(logs), 1)
        self.assertIn("admin_username", logs[0]["details"])
        self.assertIn("admin_password", logs[0]["details"])

    def test_03_transaction_update_guard_and_audits(self):
        club = self.create_club(suffix="tx03")
        club_id = club["club"]["id"]
        headers, _ = self.admin_headers(club)

        status, tx, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/transactions",
            body={
                "category": "expense",
                "type": "expense_court",
                "amount": 150000,
                "description": "Thuê sân tuần 1",
                "date": "2026-12-01",
            },
            headers=headers,
        )
        self.assertEqual(status, 201, tx)

        status, updated, _ = self.api(
            "PUT",
            f"/api/clubs/{club_id}/transactions/{tx['id']}",
            body={
                "category": "income",
                "type": "income_other",
                "amount": 200000,
                "description": "Đã sửa giao dịch",
                "date": "2026-12-02",
            },
            headers=headers,
        )
        self.assertEqual(status, 200, updated)
        self.assertEqual(updated["category"], "income")
        self.assertEqual(updated["type"], "income_other")
        self.assertEqual(updated["amount"], 200000)
        self.assertEqual(updated["description"], "Đã sửa giao dịch")
        self.assertEqual(updated["date"], "2026-12-02")

        for bad in (
            {"amount": 0},
            {"category": "other"},
            {"description": "   "},
            {"date": "2026-13-99"},
            {"type": ""},
        ):
            status, err, _ = self.api(
                "PUT",
                f"/api/clubs/{club_id}/transactions/{tx['id']}",
                body=bad,
                headers=headers,
            )
            self.assertEqual(status, 400, (bad, err))

        # View token cannot edit transactions.
        status, view, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/verify-view",
            body={"password": "ViewPass!2026"},
        )
        self.assertEqual(status, 200, view)
        status, _, _ = self.api(
            "PUT",
            f"/api/clubs/{club_id}/transactions/{tx['id']}",
            body={"amount": 123},
            headers={"X-View-Token": view["viewToken"]},
        )
        self.assertEqual(status, 403)

        # Auto-generated match-loss transaction cannot be edited directly.
        status, m1, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/members",
            body={"name": "VĐV A", "gender": "male"},
            headers=headers,
        )
        self.assertEqual(status, 201, m1)
        status, m2, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/members",
            body={"name": "VĐV B", "gender": "male"},
            headers=headers,
        )
        self.assertEqual(status, 201, m2)
        status, match, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/matches",
            body={
                "matchType": "singles",
                "team1Player1Id": m1["id"],
                "team2Player1Id": m2["id"],
                "team1Name": "A",
                "team2Name": "B",
                "detailScore": "21-15",
                "winnerTeam": 1,
                "lossFeePerPlayer": 25000,
            },
            headers=headers,
        )
        self.assertEqual(status, 201, match)
        status, report, _ = self.api(
            "GET", f"/api/clubs/{club_id}/fund-report", headers=headers
        )
        self.assertEqual(status, 200, report)
        auto_tx = next(
            t for t in report["transactions"] if t.get("relatedMatchId") == match["id"]
        )
        status, err, _ = self.api(
            "PUT",
            f"/api/clubs/{club_id}/transactions/{auto_tx['id']}",
            body={"amount": 99999},
            headers=headers,
        )
        self.assertEqual(status, 400, err)
        self.assertIn("tự động", err["error"])

        # Delete a manual transaction and verify audit entries.
        status, deleted, _ = self.api(
            "DELETE",
            f"/api/clubs/{club_id}/transactions/{tx['id']}",
            headers=headers,
        )
        self.assertEqual(status, 200, deleted)
        status, logs, _ = self.api(
            "GET", f"/api/clubs/{club_id}/audit-logs", headers=headers
        )
        self.assertEqual(status, 200, logs)
        actions = [l["action"] for l in logs]
        self.assertIn("club_create_transaction", actions)
        self.assertIn("club_update_transaction", actions)
        self.assertIn("club_delete_transaction", actions)

    def test_04_delete_audits_member_match_tournament_join_token(self):
        club = self.create_club(suffix="audit04")
        club_id = club["club"]["id"]
        headers, _ = self.admin_headers(club)

        # Member deletion audit.
        status, member, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/members",
            body={"name": "Thành viên tạm"},
            headers=headers,
        )
        self.assertEqual(status, 201, member)
        status, _, _ = self.api(
            "DELETE", f"/api/clubs/{club_id}/members/{member['id']}", headers=headers
        )
        self.assertEqual(status, 204)

        # Club match deletion audit.
        status, a, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/members",
            body={"name": "Người A"},
            headers=headers,
        )
        self.assertEqual(status, 201, a)
        status, b, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/members",
            body={"name": "Người B"},
            headers=headers,
        )
        self.assertEqual(status, 201, b)
        status, match, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/matches",
            body={
                "matchType": "singles",
                "team1Player1Id": a["id"],
                "team2Player1Id": b["id"],
                "team1Name": "A",
                "team2Name": "B",
                "detailScore": "21-10",
                "winnerTeam": 1,
                "lossFeePerPlayer": 0,
            },
            headers=headers,
        )
        self.assertEqual(status, 201, match)
        status, deleted, _ = self.api(
            "DELETE", f"/api/clubs/{club_id}/matches/{match['id']}", headers=headers
        )
        self.assertEqual(status, 200, deleted)

        # Tournament deletion audit.
        tournament = self.create_tournament(club_id, headers, groupCount=1)
        status, _, _ = self.api(
            "DELETE", f"/api/tournaments/{tournament['id']}", headers=headers
        )
        self.assertEqual(status, 204)

        # Join-token create/revoke audits.
        status, token, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/join-tokens",
            body={"ttlMinutes": 30},
            headers=headers,
        )
        self.assertEqual(status, 201, token)
        status, revoked, _ = self.api(
            "DELETE",
            f"/api/clubs/{club_id}/join-tokens/{token['id']}",
            headers=headers,
        )
        self.assertEqual(status, 200, revoked)

        status, logs, _ = self.api(
            "GET", f"/api/clubs/{club_id}/audit-logs?limit=100", headers=headers
        )
        self.assertEqual(status, 200, logs)
        actions = {l["action"] for l in logs}
        self.assertTrue(
            {
                "club_delete_member",
                "club_delete_match",
                "club_delete_tournament",
                "club_create_join_token",
                "club_revoke_join_token",
            }.issubset(actions),
            actions,
        )


class SuperAdminUpgradeTests(FixBase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        status, body, _ = http_post_login(cls.server.base)
        assert status == 200, body
        cls.super_headers = {"X-Super-Token": body["superToken"]}

    def test_01_super_edit_club(self):
        club = self.create_club(suffix="sedit01")
        club_id = club["club"]["id"]
        new_slug = f"super-edited-{uuid.uuid4().hex[:6]}"

        status, updated, _ = self.api(
            "PATCH",
            f"/api/super/clubs/{club_id}",
            body={
                "name": "CLB Super Sửa",
                "slug": new_slug,
                "sport": "Bóng bàn",
                "region": "Hà Nội",
                "phone": "0911222333",
                "location": "Cầu Giấy",
                "description": "Sửa bởi super",
                "logoUrl": TINY_PNG,
                "defaultLossFeePerPlayer": 40000,
                "isPublic": True,
                "dataClass": "demo",
            },
            headers=self.super_headers,
        )
        self.assertEqual(status, 200, updated)
        self.assertEqual(updated["slug"], new_slug)
        self.assertEqual(updated["sport"], "Bóng bàn")
        self.assertEqual(updated["dataClass"], "demo")
        self.assertEqual(updated["defaultLossFeePerPlayer"], 40000)
        self.assertEqual(updated["logoUrl"], TINY_PNG)

        # Validation errors.
        status, err, _ = self.api(
            "PATCH",
            f"/api/super/clubs/{club_id}",
            body={"dataClass": "unknown"},
            headers=self.super_headers,
        )
        self.assertEqual(status, 400, err)
        status, err, _ = self.api(
            "PATCH",
            f"/api/super/clubs/{club_id}",
            body={"logoUrl": "not-a-data-url"},
            headers=self.super_headers,
        )
        self.assertEqual(status, 400, err)
        status, err, _ = self.api(
            "PATCH",
            f"/api/super/clubs/{club_id}",
            body={"defaultLossFeePerPlayer": -5},
            headers=self.super_headers,
        )
        self.assertEqual(status, 400, err)
        # Duplicate slug against another club is rejected.
        other = self.create_club(suffix="sedit01b")
        status, err, _ = self.api(
            "PATCH",
            f"/api/super/clubs/{club_id}",
            body={"slug": other["club"]["slug"]},
            headers=self.super_headers,
        )
        self.assertEqual(status, 400, err)
        self.assertIn("Slug", err["error"])
        status, err, _ = self.api(
            "PATCH",
            f"/api/super/clubs/{club_id}",
            body={"slug": other["club"]["slug"]},
            headers={"X-Super-Token": "invalid"},
        )
        self.assertEqual(status, 403, err)

        status, logs, _ = self.api(
            "GET",
            f"/api/super/audit-logs?action=super_update_club&clubId={club_id}",
            headers=self.super_headers,
        )
        self.assertEqual(status, 200, logs)
        self.assertTrue(logs)
        self.assertIn("fields=", logs[0]["details"])

    def test_02_super_tournament_list_filters_and_delete_cleanup(self):
        club = self.create_club(suffix="stour02")
        club_id = club["club"]["id"]
        headers, _ = self.admin_headers(club)
        name = f"Giải Super Alpha {uuid.uuid4().hex[:6]}"
        tournament = self.create_tournament(club_id, headers, name=name, groupCount=1)
        tid = tournament["id"]

        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=headers)
        self.assertEqual(status, 200, detail)
        group_id = detail["groups"][0]["id"]
        status, team, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": "Đội Một",
                "groupId": group_id,
                "player1Name": "Người 1",
                "player2Name": "Người 2",
            },
            headers=headers,
        )
        self.assertEqual(status, 201, team)

        status, rows, _ = self.api(
            "GET", "/api/super/tournaments", headers=self.super_headers
        )
        self.assertEqual(status, 200, rows)
        row = next(r for r in rows if r["id"] == tid)
        self.assertEqual(row["clubId"], club_id)
        self.assertEqual(row["clubSlug"], club["club"]["slug"])
        self.assertEqual(row["name"], name)
        self.assertEqual(row["categoryCount"], 1)
        self.assertEqual(row["teamCount"], 1)
        self.assertEqual(row["matchCount"], 0)
        self.assertEqual(row["completedMatchCount"], 0)
        self.assertEqual(row["status"], "scheduled")

        # Query filters: q (name/club), clubId, status.
        status, filtered, _ = self.api(
            "GET",
            f"/api/super/tournaments?q={uuid.uuid4().hex[:4]}&clubId={club_id}",
            headers=self.super_headers,
        )
        self.assertEqual(status, 200, filtered)
        self.assertEqual(filtered, [])
        status, filtered, _ = self.api(
            "GET",
            f"/api/super/tournaments?q={name.split()[-1]}&clubId={club_id}",
            headers=self.super_headers,
        )
        self.assertEqual(status, 200, filtered)
        self.assertEqual([r["id"] for r in filtered], [tid])
        status, completed, _ = self.api(
            "GET",
            f"/api/super/tournaments?status=completed&clubId={club_id}",
            headers=self.super_headers,
        )
        self.assertEqual(status, 200, completed)
        self.assertEqual(completed, [])

        status, _, _ = self.api("GET", "/api/super/tournaments")
        self.assertEqual(status, 403)
        status, _, _ = self.api(
            "DELETE", f"/api/super/tournaments/{tid}", headers={"X-Super-Token": "bad"}
        )
        self.assertEqual(status, 403)

        # Permanent delete cleans up dependents and audits the action.
        status, deleted, _ = self.api(
            "DELETE", f"/api/super/tournaments/{tid}", headers=self.super_headers
        )
        self.assertEqual(status, 200, deleted)
        self.assertTrue(deleted["success"])
        status, _, _ = self.api("GET", f"/api/tournaments/{tid}", headers=headers)
        self.assertEqual(status, 404)
        status, rows_after, _ = self.api(
            "GET", f"/api/super/tournaments?clubId={club_id}", headers=self.super_headers
        )
        self.assertEqual(rows_after, [])
        status, _, _ = self.api(
            "DELETE", f"/api/super/tournaments/{tid}", headers=self.super_headers
        )
        self.assertEqual(status, 404)

        status, logs, _ = self.api(
            "GET",
            f"/api/super/audit-logs?action=super_delete_tournament&clubId={club_id}",
            headers=self.super_headers,
        )
        self.assertEqual(status, 200, logs)
        self.assertEqual(len(logs), 1)
        self.assertIn(f"tournament_id={tid}", logs[0]["details"])
        self.assertIn(name, logs[0]["details"])

        # Super deleting a whole club with tournament/team data still works.
        status, club_deleted, _ = self.api(
            "DELETE", f"/api/super/clubs/{club_id}", headers=self.super_headers
        )
        self.assertEqual(status, 200, club_deleted)
        status, _, _ = self.api(
            "GET", f"/api/clubs/slug/{club['club']['slug']}"
        )
        self.assertEqual(status, 404)

    def test_03_super_audit_filters(self):
        club = self.create_club(suffix="saud03")
        club_id = club["club"]["id"]
        headers, _ = self.admin_headers(club)
        status, tx, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/transactions",
            body={
                "category": "income",
                "type": "income_other",
                "amount": 50000,
                "description": "Quỹ tháng 12",
                "date": "2026-12-05",
            },
            headers=headers,
        )
        self.assertEqual(status, 201, tx)

        status, logs, _ = self.api(
            "GET",
            f"/api/super/audit-logs?clubId={club_id}&role=club_admin&q=income_other",
            headers=self.super_headers,
        )
        self.assertEqual(status, 200, logs)
        self.assertEqual(len(logs), 1, logs)
        self.assertEqual(logs[0]["action"], "club_create_transaction")

        status, logs, _ = self.api(
            "GET",
            f"/api/super/audit-logs?clubId={club_id}&action=club_create_transaction&limit=1",
            headers=self.super_headers,
        )
        self.assertEqual(status, 200, logs)
        self.assertEqual(len(logs), 1)
        status, empty, _ = self.api(
            "GET",
            f"/api/super/audit-logs?clubId={club_id}&q=khong-co-gi-khop-{uuid.uuid4().hex[:6]}",
            headers=self.super_headers,
        )
        self.assertEqual(status, 200, empty)
        self.assertEqual(empty, [])
        status, _, _ = self.api(
            "GET", "/api/super/audit-logs?limit=0", headers=self.super_headers
        )
        self.assertEqual(status, 422)


def http_post_login(base):
    from tests.test_satellite import http_request

    return http_request(
        "POST",
        base + "/api/super/login",
        body={"username": SUPER_USER, "password": SUPER_PASS},
    )
