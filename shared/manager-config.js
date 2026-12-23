// Client-side manager list — UX gating only (nav links, manager-only
// buttons). The real gate is the database's `managers` table + is_manager()
// (migration 043), enforced by RLS; keep the two lists in sync.
const ADMIN_EMAILS = ['greg@turbineenergyuk.co.uk', 'tim@turbineenergyuk.co.uk', 'vicky@turbineenergyuk.co.uk', 'jackie@turbineenergyuk.co.uk'];
function isAdmin(user) { return ADMIN_EMAILS.includes((user?.email || '').toLowerCase()); }

// Accounts (migration 095, Greg 2026-12-04): reads the Prices page and the
// commission claims, enters final costs. The database's accounts_users table
// + is_accounts() is the real gate; keep the two lists in sync.
const ACCOUNTS_EMAILS = ['jackie@turbineenergyuk.co.uk'];
function isAccounts(user) { return ACCOUNTS_EMAILS.includes((user?.email || '').toLowerCase()); }
function canDoCosts(user) { return isAdmin(user) || isAccounts(user); }
