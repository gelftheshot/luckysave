use anchor_lang::prelude::*;

/// Custom errors. Codes start at 6000 in this order (PoolFull = 6000,
/// InvalidSlotHashes = 6014, RemainderTooSmall = 6017, InvalidName = 6018,
/// DepositBoxEmpty = 6019); the app relies on the order, so append only.
#[error_code]
pub enum LuckySaveError {
    #[msg("The pool is full: it already has the maximum of 64 savers")]
    PoolFull,
    #[msg("A prize draw is in progress. Deposits and withdrawals reopen as soon as the winner is picked")]
    DrawInProgress,
    #[msg(
        "The draw is not ready yet: wait for the next draw time (or for start_draw to be called)"
    )]
    DrawNotReady,
    #[msg("There is no prize to draw yet: the prize pot is empty")]
    NoPrize,
    #[msg("There are no savers in the pool")]
    NoSavers,
    #[msg("The draw's slots have not been produced yet (the target slot and the slot 8 later): try again in a few seconds")]
    TargetSlotNotReached,
    #[msg(
        "The draw window has passed (the target slot hash is no longer available): call rearm_draw"
    )]
    DrawExpired,
    #[msg("rearm_draw is only allowed once the draw window has passed (exactly when draw fails with DrawExpired); until then, call draw")]
    RearmNotAllowed,
    #[msg("Insufficient balance: you cannot withdraw more than you have saved")]
    InsufficientBalance,
    #[msg("No savings found for this account in this pool")]
    SaverNotFound,
    #[msg("Not authorized: only the account owner can do this (the pool's relayer may act only for savers it credited), and only the pool authority can change settings")]
    Unauthorized,
    #[msg("The deposit has not arrived in the vault: there are no unallocated funds to credit")]
    UnallocatedFundsMissing,
    #[msg("Amount too small: the minimum deposit is 1 USDC, and other amounts must be above zero")]
    AmountTooSmall,
    #[msg("Arithmetic overflow")]
    MathOverflow,
    #[msg("The SlotHashes sysvar data is invalid")]
    InvalidSlotHashes,
    #[msg("The draw interval must be between 60 seconds and 30 days")]
    InvalidDrawInterval,
    #[msg("The next draw can be scheduled at most 30 days ahead")]
    NextDrawTooFar,
    #[msg("A partial withdrawal must leave at least 1 USDC saved: withdraw everything, or leave at least 1 USDC")]
    RemainderTooSmall,
    #[msg("The circle name must be 1 to 32 bytes long, not counting spaces at either end (emoji and accented letters take 2 to 4 bytes each)")]
    InvalidName,
    #[msg("Nothing to sweep: no USDC has arrived in this saver's deposit box yet")]
    DepositBoxEmpty,
    // ------------------------------------------------------- Fair Grants
    // Appended after DepositBoxEmpty: FairNotOpen = 6020 ... TooManyRemovals = 6041.
    #[msg("This grant draw is not open: its applicant list is already locked")]
    FairNotOpen,
    #[msg("This grant draw's deadline has passed: applications and removals closed then")]
    FairClosedForEntries,
    #[msg("This grant draw is full: it already has the maximum of 200 applicants")]
    FairFull,
    #[msg("This wallet has already applied to this grant draw")]
    AlreadyEntered,
    #[msg("This wallet is not on the applicant list")]
    NotEntrant,
    #[msg("The recipients can only be picked once the applicant list is locked (commit_fair_draw), and only once")]
    FairNotCommitted,
    #[msg("The recipients have not been picked yet")]
    FairNotRevealed,
    #[msg("The grant vault does not hold enough USDC to pay every recipient (an invariant check: the lock picks only as many recipients as the vault can pay)")]
    Underfunded,
    #[msg("This recipient has already been paid")]
    AlreadyPaid,
    #[msg("This draw hands out allocations only (0 USDC per recipient): there is nothing to fund or pay")]
    NothingToPay,
    #[msg("The number of grants (winners_wanted) must be between 1 and 20")]
    InvalidWinnersWanted,
    #[msg("The criteria must be at most 200 bytes long, not counting spaces at either end (emoji and accented letters take 2 to 4 bytes each)")]
    InvalidCriteria,
    #[msg("The grant name must be 1 to 32 bytes long, not counting spaces at either end (emoji and accented letters take 2 to 4 bytes each)")]
    InvalidFairName,
    #[msg(
        "The deadline (closes_at, unix seconds) must be in the future and at most 365 days ahead"
    )]
    InvalidDeadline,
    #[msg("Applications are still open: the applicant list can be locked only at or after the deadline")]
    DeadlineNotReached,
    #[msg("Nobody applied, so there is no applicant list to lock: the organizer can close the draw and reclaim the funds")]
    NoEntrants,
    #[msg("The reveal window has passed (the target slot hash is no longer available): call rearm_fair_draw")]
    RevealExpired,
    #[msg("rearm_fair_draw is only allowed once the reveal window has passed (exactly when reveal_fair_draw fails with RevealExpired); until then, call reveal_fair_draw")]
    FairRearmNotAllowed,
    #[msg("There is no recipient at that position, or this wallet is not that recipient")]
    NotAWinner,
    #[msg("The draw can be closed only once every recipient has been paid or 30 days after the pick (at once for allocation-only draws), or after the deadline if nobody is on the list")]
    CloseNotAllowed,
    #[msg("The organizer removed this wallet from this grant draw, so it cannot apply again")]
    RemovedByOrganizer,
    #[msg("Reserved: no longer returned (removals before the deadline are never refused; only the first 50 removed wallets are remembered)")]
    TooManyRemovals,
}
