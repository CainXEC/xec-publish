-- =============================================================================
--  retired_addresses.sql — stolen wallets can no longer act for their account.
--  Safe to re-run.
--
--  A paid post, comment, reaction or tip belongs to the account whose linked
--  address PAID. account_addresses.retired_at tells the site to refuse those
--  payments (resolveOrCreateAccount in lib/walletAuth.ts). The row stays linked,
--  so articles the wallet unlocked stay unlocked.
--
--  RUN THIS BEFORE DEPLOYING the code that reads the column.
-- =============================================================================

alter table account_addresses add column if not exists retired_at timestamptz;

-- Stolen 2026-12-27, plus the two Pockets whose keys come from the stolen words.
-- Never touches a main (primary) address.
update account_addresses
   set retired_at = coalesce(retired_at, now()), kind = 'pocket'
 where not is_primary
   and lower(replace(address, 'ecash:', '')) in (
     'qp54xhk40f3fewpkp80pa9v28jr6940fmv38nxlahf', -- @cain
     'qrxp9gg26mgudrv6uzn7mnw4knvhtwm6svln3aezpm', -- @cain's old Pocket
     'qpw8gv2d7lahzfzsnakwefmfs6jhwex5zyfnejs2k6', -- @proofofwriting (mint wallet)
     'qzdsqjupncd7g6apeeggx2palxr5pzqj9ct4ddr2tq', -- @proofofwriting's old Pocket
     'qzxr8qtmaycth603fqhg780cymu0sm0ysuj05ephls', -- @POW_AGENT0
     'qzwkp4jrg5xh5ml25pcp435mn6uslncqeusfpupf4e'  -- @POW_AGENT1
   );

-- @proofofwriting's old Pocket is still its CURRENT one: forget it (it is empty),
-- so nobody tops it up. The next Pocket is made from the new wallet.
delete from pocket_wallets
 where lower(replace(address, 'ecash:', '')) = 'qzdsqjupncd7g6apeeggx2palxr5pzqj9ct4ddr2tq';

-- Should list 6 rows.
select address, retired_at from account_addresses where retired_at is not null order by address;
