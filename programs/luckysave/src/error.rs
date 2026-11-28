use anchor_lang::prelude::*;

/// Custom errors. Codes start at 6000 in this order (PoolFull = 6000,
/// InvalidSlotHashes = 6014, RemainderTooSmall = 6017); the app relies on the
/// order, so append only.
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
    #[msg("The draw's target slot has not been reached yet: try again in a few seconds")]
    TargetSlotNotReached,
    #[msg(
        "The draw window has passed (the target slot hash is no longer available): call rearm_draw"
    )]
    DrawExpired,
    #[msg("rearm_draw is only allowed once the draw window has passed (the target slot's hash is gone and 400+ slots have elapsed); until then, call draw")]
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
}
