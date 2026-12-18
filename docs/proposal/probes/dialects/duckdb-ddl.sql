CREATE TYPE customer_status AS ENUM ('active','churned');
CREATE SEQUENCE seq_hub_customer START 1;
CREATE TABLE hub_customer (
  hub_customer_id BIGINT PRIMARY KEY DEFAULT nextval('seq_hub_customer'),
  customer_bk VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(200),
  status customer_status,
  amount DECIMAL(18,2) CHECK (amount >= 0),
  load_dts TIMESTAMP NOT NULL DEFAULT now(),
  flag BOOLEAN,
  uid UUID,
  note_txt VARCHAR
);
COMMENT ON TABLE hub_customer IS '客户 Hub';
COMMENT ON COLUMN hub_customer.customer_bk IS '业务键';
CREATE TABLE sat_customer (
  sat_id BIGINT PRIMARY KEY,
  hub_customer_id BIGINT NOT NULL REFERENCES hub_customer(hub_customer_id),
  valid_from TIMESTAMP,
  valid_to TIMESTAMP,
  is_current BOOLEAN
);
CREATE INDEX idx_sat_hub ON sat_customer(hub_customer_id);
