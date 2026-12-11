create table if not exists funds (
  id text primary key, name text not null, short_name text, base_ccy text default 'USD', sort int default 0);
insert into funds (id,name,short_name,sort) values
 ('income','Entropy Income Fund','Income Fund',1),
 ('growth','Entropy Multi-Asset Fund','Growth Fund',2)
 on conflict (id) do nothing;
create table if not exists nav_history (
  fund_id text references funds(id), date date, nav numeric, cash numeric,
  primary key (fund_id,date));
create table if not exists positions (
  fund_id text references funds(id), as_of date, symbol text, description text,
  asset_class text, currency text, quantity numeric, price numeric,
  market_value numeric, cost_basis numeric, unrealized_pnl numeric, pct_nav numeric,
  source text default 'ibkr',
  primary key (fund_id,as_of,symbol,source));
create table if not exists documents (
  id bigserial primary key, drive_file_id text unique, fund_id text, counterparty text,
  doc_type text, period text, name text not null, folder text,
  status text default 'received', error text,
  received_at timestamptz default now(), processed_at timestamptz);
create table if not exists sync_log (
  id bigserial primary key, source text, status text, message text,
  started_at timestamptz default now());
alter table funds enable row level security;
alter table nav_history enable row level security;
alter table positions enable row level security;
alter table documents enable row level security;
alter table sync_log enable row level security;

-- added later: parsed figures per document, and a safe home for the Drive fallback token
alter table documents add column if not exists extracted jsonb;
create table if not exists app_secrets (key text primary key, value text not null, updated_at timestamptz default now());
alter table app_secrets enable row level security;
create table if not exists fx_rates (base text, quote text, date date, rate numeric not null, fixing_date date, primary key (base, quote, date));
alter table fx_rates enable row level security;
create table if not exists benchmark_history (symbol text, date date, close numeric not null, primary key (symbol, date));
alter table benchmark_history enable row level security;
create table if not exists app_settings (key text primary key, value text);
alter table app_settings enable row level security;
insert into app_settings (key, value) values ('benchmark_symbol','^spx'), ('benchmark_name','S&P 500'), ('risk_free','0.04')
  on conflict (key) do nothing;
