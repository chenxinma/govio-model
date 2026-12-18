CREATE TABLE "customer" (
  "id" bigint GENERATED AS IDENTITY PRIMARY KEY,
  "code" varchar(32) UNIQUE NOT NULL,
  "name" varchar(200) NOT NULL,
  "status" varchar(20) DEFAULT 'active' NOT NULL,
  "id_card" varchar(32),
  "region_code" varchar(10),
  "created_at" timestamp NOT NULL
);

CREATE TABLE "orders" (
  "order_id" bigint GENERATED AS IDENTITY PRIMARY KEY,
  "customer_id" bigint NOT NULL,
  "order_no" varchar(32) UNIQUE NOT NULL,
  "amount" decimal(18,2) NOT NULL,
  "status" varchar(20) DEFAULT 'new' NOT NULL,
  "ordered_at" timestamp NOT NULL
);

CREATE TABLE "order_line" (
  "line_id" bigint GENERATED AS IDENTITY PRIMARY KEY,
  "order_id" bigint NOT NULL,
  "product_id" bigint NOT NULL,
  "product_name" varchar(200),
  "unit_price" decimal(18,2) NOT NULL,
  "qty" int NOT NULL
);

COMMENT ON TABLE "customer" IS '客户主数据（贴源 3NF）';

COMMENT ON TABLE "orders" IS '订单主数据（贴源 3NF）';

COMMENT ON TABLE "order_line" IS '订单明细（贴源 3NF，含一处传递依赖供 N3-003 判定）';

ALTER TABLE "orders" ADD FOREIGN KEY ("customer_id") REFERENCES "customer" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "order_line" ADD FOREIGN KEY ("order_id") REFERENCES "orders" ("order_id") DEFERRABLE INITIALLY IMMEDIATE;
