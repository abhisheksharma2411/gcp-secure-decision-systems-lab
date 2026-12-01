-- NOT EXECUTED. This lab has no Spanner instance and no network.
-- Written against the Spanner Graph schema documentation (GoogleSQL dialect;
-- Spanner Graph needs the Enterprise or Enterprise Plus edition). The tests run
-- the TypeScript equivalents in src/; nothing here has been checked by a parser.
--
-- Layout follows "Best practices for designing a Spanner Graph schema":
--   * outgoing edges interleaved in their source node table (forward traversal)
--   * a secondary index on the destination, interleaved in the destination
--     node table, storing edge properties (reverse traversal)
--   * an informational (NOT ENFORCED) foreign key to the destination, because
--     payment hubs (merchants, payroll) are exactly the hot nodes the guide warns about

CREATE TABLE Account (
  id STRING(36) NOT NULL,
  opened_date DATE NOT NULL,
  kind STRING(16) NOT NULL,             -- personal | business
  balance_minor INT64 NOT NULL,
) PRIMARY KEY (id);

CREATE TABLE Device (
  id STRING(36) NOT NULL,
) PRIMARY KEY (id);

-- One row per payment. `id` is the PAYER's account id, so the row interleaves
-- with the account that sent it.
CREATE TABLE Transfers (
  id STRING(36) NOT NULL,
  create_time TIMESTAMP NOT NULL,
  payment_id STRING(36) NOT NULL,
  to_id STRING(36) NOT NULL,
  amount_minor INT64 NOT NULL,
  -- Set by the payment service at write time from KnownPair (below):
  -- has this payer ever paid this payee before?
  first_time_pair BOOL NOT NULL,
  CONSTRAINT FK_TransfersTo FOREIGN KEY (to_id) REFERENCES Account (id) NOT ENFORCED,
) PRIMARY KEY (id, create_time, payment_id),
  INTERLEAVE IN PARENT Account ON DELETE CASCADE;

CREATE INDEX TransfersByPayee
  ON Transfers (to_id, create_time)
  STORING (amount_minor, first_time_pair),
  INTERLEAVE IN Account;

CREATE TABLE UsesDevice (
  id STRING(36) NOT NULL,               -- account id
  device_id STRING(36) NOT NULL,
  first_seen TIMESTAMP NOT NULL,
) PRIMARY KEY (id, device_id),
  INTERLEAVE IN PARENT Account ON DELETE CASCADE;

CREATE INDEX UsesDeviceByDevice
  ON UsesDevice (device_id)
  STORING (first_seen);

-- Payer/payee pairs seen in the last twelve months. Computed in BigQuery from
-- payment history and written here with EXPORT DATA (reverse ETL).
CREATE TABLE KnownPair (
  payer_id STRING(36) NOT NULL,
  payee_id STRING(36) NOT NULL,
  first_seen DATE NOT NULL,
) PRIMARY KEY (payer_id, payee_id);

CREATE PROPERTY GRAPH MuleGraph
  NODE TABLES (
    Account,
    Device
  )
  EDGE TABLES (
    Transfers
      SOURCE KEY (id) REFERENCES Account (id)
      DESTINATION KEY (to_id) REFERENCES Account (id),
    UsesDevice
      SOURCE KEY (id) REFERENCES Account (id)
      DESTINATION KEY (device_id) REFERENCES Device (id)
  );
