from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    TypeDecorator,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class UTCDateTime(TypeDecorator):
    """Store naive UTC in SQLite, return timezone-aware UTC values."""

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect):
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc).replace(tzinfo=None)

    def process_result_value(self, value: datetime | None, dialect):
        if value is None:
            return None
        return value.replace(tzinfo=timezone.utc)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    uid: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    display_name: Mapped[str | None] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(32), default="admin", nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class SuperAdmin(Base):
    __tablename__ = "super_admins"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(100), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class Club(Base):
    __tablename__ = "clubs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    slug: Mapped[str] = mapped_column(String(200), unique=True, nullable=False, index=True)
    description: Mapped[str | None] = mapped_column(Text)
    location: Mapped[str | None] = mapped_column(String(255))
    phone: Mapped[str | None] = mapped_column(String(50))
    logo_url: Mapped[str | None] = mapped_column(Text)
    default_loss_fee_per_player: Mapped[int] = mapped_column(Integer, default=20000, nullable=False)
    currency: Mapped[str] = mapped_column(String(10), default="VND", nullable=False)
    sport: Mapped[str] = mapped_column(String(50), default="Cầu lông", nullable=False)
    region: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    admin_username: Mapped[str | None] = mapped_column(String(100))
    admin_password_hash: Mapped[str | None] = mapped_column(Text)
    view_password_hash: Mapped[str | None] = mapped_column(Text)
    admin_uid: Mapped[str | None] = mapped_column(String(128))
    data_class: Mapped[str] = mapped_column(String(20), default="real", nullable=False)
    is_public: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class ClubJoinToken(Base):
    __tablename__ = "club_join_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    club_id: Mapped[int] = mapped_column(
        ForeignKey("clubs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    created_by: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    actor: Mapped[str] = mapped_column(String(100), nullable=False)
    role: Mapped[str] = mapped_column(String(30), nullable=False)
    action: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    club_id: Mapped[int | None] = mapped_column(Integer)
    details: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False, index=True)


class Member(Base):
    __tablename__ = "members"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    club_id: Mapped[int] = mapped_column(
        ForeignKey("clubs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    nickname: Mapped[str | None] = mapped_column(String(100))
    phone: Mapped[str | None] = mapped_column(String(50))
    date_of_birth: Mapped[str | None] = mapped_column(String(10))
    avatar_url: Mapped[str | None] = mapped_column(Text)
    skill_level: Mapped[str] = mapped_column(String(20), default="intermediate", nullable=False)
    dominant_hand: Mapped[str] = mapped_column(String(10), default="right", nullable=False)
    level: Mapped[str] = mapped_column(String(2), default="", nullable=False)
    gender: Mapped[str] = mapped_column(String(10), default="", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    total_matches: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_wins: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_losses: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_fund_contributed: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class Tournament(Base):
    __tablename__ = "tournaments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    club_id: Mapped[int] = mapped_column(
        ForeignKey("clubs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    sport: Mapped[str] = mapped_column(String(50), default="Cầu lông", nullable=False)
    format: Mapped[str] = mapped_column(String(40), default="group_stage_knockout", nullable=False)
    match_type: Mapped[str] = mapped_column(String(20), default="doubles", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="ongoing", nullable=False)
    prize_pool: Mapped[str | None] = mapped_column(Text)
    champion_team: Mapped[str | None] = mapped_column(String(255))
    runner_up_team: Mapped[str | None] = mapped_column(String(255))
    third_place_team: Mapped[str | None] = mapped_column(String(255))
    start_date: Mapped[str | None] = mapped_column(String(20))
    end_date: Mapped[str | None] = mapped_column(String(20))
    rules_note: Mapped[str | None] = mapped_column(Text)
    live_rules_json: Mapped[str | None] = mapped_column(Text)
    background_url: Mapped[str | None] = mapped_column(Text)
    auto_advance_knockout: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    has_third_place_match: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class TournamentCategory(Base):
    __tablename__ = "tournament_categories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tournament_id: Mapped[int] = mapped_column(
        ForeignKey("tournaments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    format: Mapped[str] = mapped_column(String(40), default="group_stage_knockout", nullable=False)
    match_type: Mapped[str] = mapped_column(String(20), default="doubles", nullable=False)
    pair_gender: Mapped[str] = mapped_column(String(20), default="", nullable=False)
    level: Mapped[str] = mapped_column(String(20), default="", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="scheduled", nullable=False)
    champion_team: Mapped[str | None] = mapped_column(String(255))
    runner_up_team: Mapped[str | None] = mapped_column(String(255))
    third_place_team: Mapped[str | None] = mapped_column(String(255))
    live_rules_json: Mapped[str | None] = mapped_column(Text)
    auto_advance_knockout: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    has_third_place_match: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    order_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class TournamentGroup(Base):
    __tablename__ = "tournament_groups"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tournament_id: Mapped[int] = mapped_column(
        ForeignKey("tournaments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("tournament_categories.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(50), nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class TournamentCourt(Base):
    __tablename__ = "tournament_courts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tournament_id: Mapped[int] = mapped_column(
        ForeignKey("tournaments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    order_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class TournamentTeam(Base):
    __tablename__ = "tournament_teams"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tournament_id: Mapped[int] = mapped_column(
        ForeignKey("tournaments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    group_id: Mapped[int | None] = mapped_column(
        ForeignKey("tournament_groups.id", ondelete="SET NULL"), index=True
    )
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("tournament_categories.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    player1_id: Mapped[int | None] = mapped_column(ForeignKey("members.id", ondelete="SET NULL"))
    player2_id: Mapped[int | None] = mapped_column(ForeignKey("members.id", ondelete="SET NULL"))
    player1_name: Mapped[str | None] = mapped_column(String(200))
    player2_name: Mapped[str | None] = mapped_column(String(200))
    level: Mapped[str] = mapped_column(String(20), default="", nullable=False)
    gender: Mapped[str] = mapped_column(String(20), default="", nullable=False)
    is_pending: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    points: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    matches_played: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    matches_won: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    matches_lost: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    sets_won: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    sets_lost: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    point_difference: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    rank: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class Match(Base):
    __tablename__ = "matches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    club_id: Mapped[int] = mapped_column(
        ForeignKey("clubs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    match_type: Mapped[str] = mapped_column(String(20), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="completed", nullable=False)
    team1_player1_id: Mapped[int | None] = mapped_column(ForeignKey("members.id", ondelete="SET NULL"))
    team1_player2_id: Mapped[int | None] = mapped_column(ForeignKey("members.id", ondelete="SET NULL"))
    team1_name: Mapped[str] = mapped_column(String(255), nullable=False)
    team2_player1_id: Mapped[int | None] = mapped_column(ForeignKey("members.id", ondelete="SET NULL"))
    team2_player2_id: Mapped[int | None] = mapped_column(ForeignKey("members.id", ondelete="SET NULL"))
    team2_name: Mapped[str] = mapped_column(String(255), nullable=False)
    sets_team1: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    sets_team2: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    detail_score: Mapped[str] = mapped_column(String(255), nullable=False)
    winner_team: Mapped[int] = mapped_column(Integer, nullable=False)
    loss_fee_per_player: Mapped[int] = mapped_column(Integer, default=20000, nullable=False)
    total_fund_collected: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_fund_paid: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    note: Mapped[str | None] = mapped_column(Text)
    court_name: Mapped[str | None] = mapped_column(String(100))
    tournament_id: Mapped[int | None] = mapped_column(
        ForeignKey("tournaments.id", ondelete="SET NULL"), index=True
    )
    recorded_by: Mapped[str | None] = mapped_column(String(255))
    played_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)

    @property
    def expected_fund(self) -> int:
        loser_count = 2 if self.match_type == "doubles" else 1
        return int(self.loss_fee_per_player or 0) * loser_count

    @property
    def missing_fund(self) -> int:
        return max(0, self.expected_fund - int(self.total_fund_collected or 0))


class TournamentMatch(Base):
    __tablename__ = "tournament_matches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tournament_id: Mapped[int] = mapped_column(
        ForeignKey("tournaments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    group_id: Mapped[int | None] = mapped_column(
        ForeignKey("tournament_groups.id", ondelete="SET NULL"), index=True
    )
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("tournament_categories.id", ondelete="CASCADE"), index=True
    )
    stage: Mapped[str] = mapped_column(String(30), default="group", nullable=False)
    round_name: Mapped[str] = mapped_column(String(120), nullable=False)
    team1_id: Mapped[int | None] = mapped_column(
        ForeignKey("tournament_teams.id", ondelete="CASCADE")
    )
    team2_id: Mapped[int | None] = mapped_column(
        ForeignKey("tournament_teams.id", ondelete="CASCADE")
    )
    score: Mapped[str | None] = mapped_column(String(120))
    winner_team_id: Mapped[int | None] = mapped_column(
        ForeignKey("tournament_teams.id", ondelete="SET NULL")
    )
    status: Mapped[str] = mapped_column(String(20), default="pending", nullable=False)
    order_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    scheduled_at: Mapped[str | None] = mapped_column(String(120))
    court_id: Mapped[int | None] = mapped_column(
        ForeignKey("tournament_courts.id", ondelete="SET NULL"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class Transaction(Base):
    __tablename__ = "transactions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    club_id: Mapped[int] = mapped_column(
        ForeignKey("clubs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    type: Mapped[str] = mapped_column(String(50), nullable=False)
    category: Mapped[str] = mapped_column(String(20), nullable=False)
    amount: Mapped[int] = mapped_column(Integer, nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    related_match_id: Mapped[int | None] = mapped_column(
        ForeignKey("matches.id", ondelete="SET NULL"), index=True
    )
    payer_member_id: Mapped[int | None] = mapped_column(
        ForeignKey("members.id", ondelete="SET NULL")
    )
    date: Mapped[str] = mapped_column(String(10), nullable=False, index=True)
    recorded_by: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class SatelliteEvent(Base):
    __tablename__ = "satellite_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    event_id: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    event_name: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    service_key: Mapped[str] = mapped_column(String(32), default="varena", nullable=False)
    page: Mapped[str | None] = mapped_column(String(512))
    screen: Mapped[str | None] = mapped_column(String(128))
    source: Mapped[str | None] = mapped_column(String(64))
    channel: Mapped[str | None] = mapped_column(String(64))
    utm_source: Mapped[str | None] = mapped_column(String(128))
    utm_medium: Mapped[str | None] = mapped_column(String(128))
    utm_campaign: Mapped[str | None] = mapped_column(String(128))
    utm_content: Mapped[str | None] = mapped_column(String(128))
    utm_term: Mapped[str | None] = mapped_column(String(128))
    device_class: Mapped[str | None] = mapped_column(String(32))
    client_timestamp: Mapped[str | None] = mapped_column(String(40))
    session_id: Mapped[str | None] = mapped_column(String(128))
    visitor_id: Mapped[str | None] = mapped_column(String(128))
    metadata_json: Mapped[str | None] = mapped_column(Text)
    is_test: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    test_reasons: Mapped[str | None] = mapped_column(Text)
    delivery_state: Mapped[str] = mapped_column(String(32), default="accepted", nullable=False)
    delivery_note: Mapped[str | None] = mapped_column(Text)
    received_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False, index=True)


class ServiceRuntimeConfig(Base):
    __tablename__ = "service_runtime_config"

    key: Mapped[str] = mapped_column(String(120), primary_key=True)
    value_json: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class RefereeAccount(Base):
    __tablename__ = "referee_accounts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    phone: Mapped[str | None] = mapped_column(String(30), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    password_hash: Mapped[str | None] = mapped_column(Text)
    google_sub: Mapped[str | None] = mapped_column(String(128), unique=True, index=True)
    email: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class TournamentRefereeInvite(Base):
    __tablename__ = "tournament_referee_invites"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tournament_id: Mapped[int] = mapped_column(
        ForeignKey("tournaments.id", ondelete="CASCADE"), unique=True, nullable=False, index=True
    )
    club_id: Mapped[int] = mapped_column(
        ForeignKey("clubs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class TournamentReferee(Base):
    __tablename__ = "tournament_referees"
    __table_args__ = (
        UniqueConstraint("tournament_id", "referee_id", name="uq_tournament_referee"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tournament_id: Mapped[int] = mapped_column(
        ForeignKey("tournaments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    club_id: Mapped[int] = mapped_column(
        ForeignKey("clubs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    referee_id: Mapped[int] = mapped_column(
        ForeignKey("referee_accounts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    joined_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class TournamentMatchReferee(Base):
    __tablename__ = "tournament_match_referees"
    __table_args__ = (
        UniqueConstraint("tournament_match_id", name="uq_tournament_match_referee"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tournament_id: Mapped[int] = mapped_column(
        ForeignKey("tournaments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    club_id: Mapped[int] = mapped_column(
        ForeignKey("clubs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    tournament_match_id: Mapped[int] = mapped_column(
        ForeignKey("tournament_matches.id", ondelete="CASCADE"), nullable=False, index=True
    )
    referee_id: Mapped[int] = mapped_column(
        ForeignKey("referee_accounts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    assigned_by: Mapped[str | None] = mapped_column(String(100))
    assigned_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class LiveMatch(Base):
    __tablename__ = "live_matches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    club_id: Mapped[int] = mapped_column(
        ForeignKey("clubs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    tournament_id: Mapped[int | None] = mapped_column(
        ForeignKey("tournaments.id", ondelete="CASCADE"), index=True
    )
    tournament_match_id: Mapped[int | None] = mapped_column(
        ForeignKey("tournament_matches.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(20), default="club", nullable=False)
    sport: Mapped[str] = mapped_column(String(50), default="Cầu lông", nullable=False)
    match_type: Mapped[str] = mapped_column(String(20), default="doubles", nullable=False)
    title: Mapped[str | None] = mapped_column(String(255))
    team1_name: Mapped[str] = mapped_column(String(255), nullable=False)
    team2_name: Mapped[str] = mapped_column(String(255), nullable=False)
    team1_player1_id: Mapped[int | None] = mapped_column(ForeignKey("members.id", ondelete="SET NULL"))
    team1_player2_id: Mapped[int | None] = mapped_column(ForeignKey("members.id", ondelete="SET NULL"))
    team2_player1_id: Mapped[int | None] = mapped_column(ForeignKey("members.id", ondelete="SET NULL"))
    team2_player2_id: Mapped[int | None] = mapped_column(ForeignKey("members.id", ondelete="SET NULL"))
    loss_fee_per_player: Mapped[int] = mapped_column(Integer, default=20000, nullable=False)
    court_name: Mapped[str | None] = mapped_column(String(100))
    note: Mapped[str | None] = mapped_column(Text)
    rules_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    state_json: Mapped[str] = mapped_column(
        Text, nullable=False, default='{"periods":[[0,0]],"currentPeriod":0}'
    )
    public_view: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="live", nullable=False, index=True)
    seq: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    final_score_text: Mapped[str | None] = mapped_column(String(255))
    final_winner_side: Mapped[int | None] = mapped_column(Integer)
    final_match_id: Mapped[int | None] = mapped_column(ForeignKey("matches.id", ondelete="SET NULL"))
    controller_referee_id: Mapped[int | None] = mapped_column(Integer)
    controller_referee_account_id: Mapped[int | None] = mapped_column(Integer)
    controller_label: Mapped[str | None] = mapped_column(String(160))
    controller_is_admin: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    controller_last_active_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    created_by: Mapped[str | None] = mapped_column(String(100))
    finalized_by: Mapped[str | None] = mapped_column(String(100))
    finalized_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class LiveReferee(Base):
    __tablename__ = "live_referees"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    live_match_id: Mapped[int] = mapped_column(
        ForeignKey("live_matches.id", ondelete="CASCADE"), nullable=False, index=True
    )
    club_id: Mapped[int] = mapped_column(
        ForeignKey("clubs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    created_by: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
    last_seen_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class LiveScoreEvent(Base):
    __tablename__ = "live_score_events"
    __table_args__ = (
        UniqueConstraint("live_match_id", "event_id", name="uq_live_event_id"),
        UniqueConstraint("live_match_id", "seq", name="uq_live_event_seq"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    live_match_id: Mapped[int] = mapped_column(
        ForeignKey("live_matches.id", ondelete="CASCADE"), nullable=False, index=True
    )
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    event_id: Mapped[str] = mapped_column(String(100), nullable=False)
    action: Mapped[str] = mapped_column(String(20), nullable=False)
    side: Mapped[int | None] = mapped_column(Integer)
    actor_type: Mapped[str] = mapped_column(String(20), default="referee", nullable=False)
    actor_name: Mapped[str | None] = mapped_column(String(120))
    actor_referee_id: Mapped[int | None] = mapped_column(Integer)
    actor_referee_account_id: Mapped[int | None] = mapped_column(Integer)
    before_json: Mapped[str] = mapped_column(Text, nullable=False)
    after_json: Mapped[str] = mapped_column(Text, nullable=False)
    undone: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    undone_by: Mapped[str | None] = mapped_column(String(100))
    target_seq: Mapped[int | None] = mapped_column(Integer)
    client_timestamp: Mapped[str | None] = mapped_column(String(40))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
