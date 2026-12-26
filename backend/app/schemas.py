from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


def to_camel(value: str) -> str:
    first, *rest = value.split("_")
    return first + "".join(part[:1].upper() + part[1:] for part in rest)


class ORMModel(BaseModel):
    model_config = ConfigDict(
        from_attributes=True,
        alias_generator=to_camel,
        populate_by_name=True,
    )


class InputModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class ResponseModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class ClubOut(ORMModel):
    id: int
    name: str
    slug: str
    description: str | None = None
    location: str | None = None
    phone: str | None = None
    logo_url: str | None = None
    default_loss_fee_per_player: int
    currency: str
    sport: str = "Cầu lông"
    region: str = ""
    admin_username: str | None = None
    admin_uid: str | None = None
    data_class: str = "real"
    is_public: bool = False
    created_at: datetime


class ClubPublicOut(ORMModel):
    """Public club fields safe to expose without authentication (no admin data)."""

    id: int
    name: str
    slug: str
    description: str | None = None
    location: str | None = None
    phone: str | None = None
    logo_url: str | None = None
    default_loss_fee_per_player: int
    currency: str
    sport: str = "Cầu lông"
    region: str = ""
    data_class: str = "real"
    is_public: bool = False
    created_at: datetime


class MemberOut(ORMModel):
    id: int
    club_id: int
    name: str
    nickname: str | None = None
    phone: str | None = None
    date_of_birth: str | None = None
    avatar_url: str | None = None
    skill_level: str
    dominant_hand: str
    level: str = ""
    gender: str = ""
    is_active: bool
    total_matches: int
    total_wins: int
    total_losses: int
    total_fund_contributed: int
    created_at: datetime


class MatchOut(ORMModel):
    id: int
    club_id: int
    match_type: str
    status: str
    team1_player1_id: int | None = None
    team1_player2_id: int | None = None
    team1_name: str
    team2_player1_id: int | None = None
    team2_player2_id: int | None = None
    team2_name: str
    sets_team1: int
    sets_team2: int
    detail_score: str
    winner_team: int
    loss_fee_per_player: int
    total_fund_collected: int
    is_fund_paid: bool
    note: str | None = None
    court_name: str | None = None
    tournament_id: int | None = None
    recorded_by: str | None = None
    played_at: datetime
    created_at: datetime
    expected_fund: int = 0
    missing_fund: int = 0


class MatchListOut(ResponseModel):
    items: list[MatchOut]
    total: int
    incomplete_count: int
    page: int
    page_size: int


class TransactionOut(ORMModel):
    id: int
    club_id: int
    type: str
    category: str
    amount: int
    description: str
    related_match_id: int | None = None
    payer_member_id: int | None = None
    date: str
    recorded_by: str | None = None
    created_at: datetime


class TournamentCourtOut(ORMModel):
    id: int
    tournament_id: int
    name: str
    order_index: int
    created_at: datetime


class TournamentCourtInput(InputModel):
    id: int | None = None
    name: str


class TournamentCategoryOut(ORMModel):
    id: int
    tournament_id: int
    name: str
    format: str
    match_type: str
    pair_gender: str = ""
    level: str = ""
    status: str
    champion_team: str | None = None
    runner_up_team: str | None = None
    third_place_team: str | None = None
    live_rules: dict | None = None
    auto_advance_knockout: bool = True
    has_third_place_match: bool = False
    order_index: int = 0
    created_at: datetime


class TournamentCategoryInput(InputModel):
    id: int | None = None
    name: str = ""
    format: str | None = None
    match_type: str | None = None
    pair_gender: str | None = None
    level: str | None = None
    group_count: int | None = None
    live_rules: dict | None = None
    auto_advance_knockout: bool | None = None
    has_third_place_match: bool | None = None


class TournamentOut(ORMModel):
    id: int
    club_id: int
    name: str
    description: str | None = None
    sport: str | None = None
    format: str
    match_type: str
    status: str
    prize_pool: str | None = None
    champion_team: str | None = None
    runner_up_team: str | None = None
    third_place_team: str | None = None
    start_date: str | None = None
    end_date: str | None = None
    rules_note: str | None = None
    live_rules: dict | None = None
    background_url: str | None = None
    auto_advance_knockout: bool = True
    has_third_place_match: bool = False
    courts: list[TournamentCourtOut] = Field(default_factory=list)
    categories: list[TournamentCategoryOut] = Field(default_factory=list)
    created_at: datetime


class TournamentGroupOut(ORMModel):
    id: int
    tournament_id: int
    category_id: int | None = None
    name: str
    created_at: datetime


class TournamentTeamOut(ORMModel):
    id: int
    tournament_id: int
    category_id: int | None = None
    group_id: int | None = None
    name: str
    player1_id: int | None = None
    player2_id: int | None = None
    player1_name: str | None = None
    player2_name: str | None = None
    level: str = ""
    gender: str = ""
    is_pending: bool = False
    points: int
    matches_played: int
    matches_won: int
    matches_lost: int
    sets_won: int
    sets_lost: int
    point_difference: int
    rank: int
    created_at: datetime


class TournamentMatchOut(ORMModel):
    id: int
    tournament_id: int
    category_id: int | None = None
    group_id: int | None = None
    stage: str
    round_name: str
    team1_id: int | None = None
    team2_id: int | None = None
    score: str | None = None
    winner_team_id: int | None = None
    status: str
    order_index: int
    scheduled_at: str | None = None
    court_id: int | None = None
    court_name: str | None = None
    created_at: datetime
    assigned_referee_id: int | None = None
    assigned_referee_name: str | None = None


class MatchRefereeAssign(InputModel):
    referee_id: int | None = None


class ClubAuthOut(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    club: ClubOut
    admin_token: str


class ClubAuthMultipleOut(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    multiple: bool = True
    matches: list[ClubAuthOut]


class PeriodStat(BaseModel):
    income: int = 0
    expense: int = 0


class FundSummary(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    current_balance: int
    total_income: int
    total_expense: int
    match_loss_fund_income: int
    membership_income: int
    sponsor_income: int
    court_expense: int
    shuttle_expense: int
    drink_expense: int
    other_expense: int


class FundReportOut(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    summary: FundSummary
    weekly_stats: dict[str, PeriodStat]
    monthly_stats: dict[str, PeriodStat]
    quarterly_stats: dict[str, PeriodStat]
    yearly_stats: dict[str, PeriodStat]
    top_champions: list[MemberOut]
    top_fund_contributors: list[MemberOut]
    transactions: list[TransactionOut]


class ClubCreate(InputModel):
    name: str
    slug: str | None = None
    admin_username: str
    admin_password: str
    view_password: str
    phone: str
    description: str = ""
    location: str = ""
    sport: str = "Cầu lông"
    region: str = ""
    default_loss_fee_per_player: int = 20000
    currency: str = "VND"


class ClubUpdate(InputModel):
    name: str | None = None
    slug: str | None = None
    description: str | None = None
    location: str | None = None
    phone: str | None = None
    sport: str | None = None
    region: str | None = None
    logo_url: str | None = None
    default_loss_fee_per_player: int | None = None
    view_password: str | None = None
    is_public: bool | None = None


class ClubAdminCredentialsUpdate(InputModel):
    current_password: str
    new_username: str | None = None
    new_password: str | None = None


class ClubLogin(InputModel):
    username: str
    password: str


class ViewVerifyBySlug(InputModel):
    slug: str
    password: str


class ViewVerify(InputModel):
    password: str


class AuthSync(InputModel):
    uid: str
    email: str
    display_name: str | None = None


class MemberCreate(InputModel):
    name: str
    nickname: str | None = ""
    phone: str | None = ""
    date_of_birth: str | None = None
    avatar_url: str | None = None
    skill_level: str = "intermediate"
    dominant_hand: str = "right"
    level: str = ""
    gender: str = ""


class MemberUpdate(InputModel):
    name: str | None = None
    nickname: str | None = None
    phone: str | None = None
    date_of_birth: str | None = None
    avatar_url: str | None = None
    skill_level: str | None = None
    dominant_hand: str | None = None
    level: str | None = None
    gender: str | None = None
    is_active: bool | None = None


class MatchCreate(InputModel):
    match_type: str
    team1_player1_id: int | None = None
    team1_player2_id: int | None = None
    team1_name: str | None = None
    team2_player1_id: int | None = None
    team2_player2_id: int | None = None
    team2_name: str | None = None
    detail_score: str | None = None
    winner_team: int | None = None
    loss_fee_per_player: int | None = None
    note: str | None = None
    court_name: str | None = None


class TransactionCreate(InputModel):
    type: str
    category: str
    amount: int
    description: str
    date: str | None = None
    recorded_by: str | None = None


class TransactionUpdate(InputModel):
    type: str | None = None
    category: str | None = None
    amount: int | None = None
    description: str | None = None
    date: str | None = None


class TournamentCreate(InputModel):
    name: str
    description: str | None = ""
    sport: str = "Cầu lông"
    format: str = "group_stage_knockout"
    match_type: str = "doubles"
    prize_pool: str | None = None
    start_date: str | None = None
    end_date: str | None = None
    rules_note: str | None = None
    group_count: int = 2
    live_rules: dict | None = None
    background_url: str | None = None
    auto_advance_knockout: bool = True
    has_third_place_match: bool = False
    courts: list[TournamentCourtInput | str] | None = None
    categories: list[TournamentCategoryInput] | None = None


class TournamentUpdate(InputModel):
    name: str | None = None
    description: str | None = None
    sport: str | None = None
    format: str | None = None
    match_type: str | None = None
    prize_pool: str | None = None
    start_date: str | None = None
    end_date: str | None = None
    rules_note: str | None = None
    group_count: int | None = None
    live_rules: dict | None = None
    background_url: str | None = None
    auto_advance_knockout: bool | None = None
    has_third_place_match: bool | None = None
    courts: list[TournamentCourtInput | str] | None = None


class TournamentTeamCreate(InputModel):
    name: str
    category_id: int | None = None
    group_id: int | None = None
    player1_id: int | None = None
    player2_id: int | None = None
    player1_name: str | None = Field(default=None, max_length=200)
    player2_name: str | None = Field(default=None, max_length=200)
    level: str = ""
    gender: str = ""
    is_pending: bool = False


class TournamentTeamUpdate(InputModel):
    name: str | None = None
    category_id: int | None = None
    group_id: int | None = None
    player1_id: int | None = None
    player2_id: int | None = None
    player1_name: str | None = Field(default=None, max_length=200)
    player2_name: str | None = Field(default=None, max_length=200)
    level: str | None = None
    gender: str | None = None
    is_pending: bool | None = None


class TournamentMatchCreate(InputModel):
    category_id: int | None = None
    group_id: int | None = None
    stage: str = "group"
    round_name: str = "Vòng bảng"
    team1_id: int | None = None
    team2_id: int | None = None
    scheduled_at: str | None = ""
    court_id: int | None = None
    order_index: int = 0


class TournamentMatchUpdate(InputModel):
    category_id: int | None = None
    group_id: int | None = None
    stage: str | None = None
    round_name: str | None = None
    team1_id: int | None = None
    team2_id: int | None = None
    scheduled_at: str | None = None
    court_id: int | None = None
    order_index: int | None = None
    score: str | None = None
    winner_team_id: int | None = None
    points_diff: int | None = None


class TournamentPodiumUpdate(InputModel):
    champion_team: str | None = None
    runner_up_team: str | None = None
    third_place_team: str | None = None
    status: str | None = "completed"


class SuperLogin(InputModel):
    username: str
    password: str


class SuperAuthOut(ResponseModel):
    username: str
    super_token: str


class SuperMeOut(ResponseModel):
    username: str
    created_at: datetime


class SuperPasswordUpdate(InputModel):
    current_password: str
    new_password: str


class SuperClubCredentialsUpdate(InputModel):
    admin_username: str | None = None
    admin_password: str | None = None
    view_password: str | None = None


class SuperClubUpdate(InputModel):
    name: str | None = None
    slug: str | None = None
    description: str | None = None
    location: str | None = None
    phone: str | None = None
    sport: str | None = None
    region: str | None = None
    logo_url: str | None = None
    default_loss_fee_per_player: int | None = None
    is_public: bool | None = None
    data_class: str | None = None


class SuperTournamentRow(ResponseModel):
    id: int
    club_id: int
    club_name: str
    club_slug: str
    name: str
    sport: str | None = None
    format: str
    match_type: str
    status: str
    start_date: str | None = None
    end_date: str | None = None
    category_count: int = 0
    team_count: int = 0
    match_count: int = 0
    completed_match_count: int = 0
    created_at: datetime


class SuperClubRow(ClubOut):
    member_count: int = 0
    match_count: int = 0
    tournament_count: int = 0
    total_income: int = 0
    total_expense: int = 0
    balance: int = 0


class SuperTotals(ResponseModel):
    club_count: int
    member_count: int
    match_count: int
    tournament_count: int
    transaction_count: int
    total_income: int
    total_expense: int
    balance: int
    match_fund_collected: int


class SuperRecentMatch(ResponseModel):
    id: int
    club_id: int
    club_name: str
    team1_name: str
    team2_name: str
    detail_score: str
    winner_team: int
    played_at: datetime


class SuperRecentTransaction(ResponseModel):
    id: int
    club_id: int
    club_name: str
    type: str
    category: str
    amount: int
    description: str
    date: str


class SuperOverviewOut(ResponseModel):
    totals: SuperTotals
    clubs: list[SuperClubRow]
    recent_matches: list[SuperRecentMatch]
    recent_transactions: list[SuperRecentTransaction]


class PublicStatsOut(ResponseModel):
    club_count: int
    member_count: int
    match_count: int
    tournament_count: int
    total_fund_collected: int
    demo_club_count: int


class PublicUpcomingTournamentOut(ResponseModel):
    id: int
    name: str
    description: str | None = None
    sport: str | None = None
    status: str
    start_date: str | None = None
    end_date: str | None = None
    background_url: str | None = None
    club_id: int
    club_name: str
    club_slug: str
    club_location: str | None = None
    club_region: str = ""
    club_logo_url: str | None = None
    categories: list[str] = Field(default_factory=list)
    team_count: int = 0
    match_count: int = 0
    completed_match_count: int = 0


class JoinTokenCreate(InputModel):
    ttl_minutes: int = 60


class JoinTokenOut(ResponseModel):
    id: int = 0
    token: str = ""
    expires_at: datetime | None = None
    expires_in_minutes: int = 0


class JoinTokenVerify(InputModel):
    token: str


class JoinTokenRevoke(InputModel):
    token_id: int


class SuperAccessLogCreate(InputModel):
    mode: str = "view"


class AuditLogOut(ORMModel):
    id: int
    actor: str
    role: str
    action: str
    club_id: int | None = None
    details: str | None = None
    created_at: datetime


class ImportFileRequest(InputModel):
    filename: str | None = None
    text: str | None = None
    base64_content: str | None = None
    group_count: int | None = None
    mode: str = "balanced"


class ImportPlayerIn(InputModel):
    name: str
    gender: str = ""
    level: str = ""
    phone: str | None = None
    member_id: int | None = None


class ImportTeamIn(InputModel):
    name: str = ""
    level: str = ""
    gender: str = ""
    is_pending: bool = False
    player1: ImportPlayerIn | None = None
    player2: ImportPlayerIn | None = None


class ImportGroupIn(InputModel):
    name: str = ""
    teams: list[ImportTeamIn] = Field(default_factory=list)


class ImportSaveRequest(InputModel):
    groups: list[ImportGroupIn] = Field(default_factory=list)


class LiveSessionCreate(InputModel):
    kind: str = "club"
    tournament_match_id: int | None = None
    match_type: str | None = None
    team1_player1_id: int | None = None
    team1_player2_id: int | None = None
    team1_name: str | None = None
    team2_player1_id: int | None = None
    team2_player2_id: int | None = None
    team2_name: str | None = None
    loss_fee_per_player: int | None = None
    court_name: str | None = None
    note: str | None = None
    title: str | None = None
    rules: dict | None = None
    public_view: bool = True
    referee_name: str | None = None


class LiveRefereeCreate(InputModel):
    name: str = "Trọng tài"


class LiveEventCreate(InputModel):
    event_id: str
    action: str
    side: int | None = None
    client_timestamp: str | None = None


class LivePeriodRequest(InputModel):
    event_id: str | None = None
    client_timestamp: str | None = None


class LiveFinalizeRequest(InputModel):
    confirm: bool = False
    event_id: str | None = None
    client_timestamp: str | None = None


class LiveUpdateRequest(InputModel):
    rules: dict | None = None
    public_view: bool | None = None


class RefereeRegister(InputModel):
    phone: str
    password: str
    full_name: str
    invite_token: str | None = None


class RefereeLogin(InputModel):
    phone: str
    password: str
    invite_token: str | None = None


class RefereeGoogleAuth(InputModel):
    credential: str
    invite_token: str | None = None
