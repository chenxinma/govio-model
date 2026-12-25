-- govio-model · duckdb DDL（生成物，勿手改；真源 = DBML + metadata）

CREATE SEQUENCE "customer_id_seq" START 1;

CREATE SEQUENCE "order_line_line_id_seq" START 1;

CREATE SEQUENCE "orders_order_id_seq" START 1;

CREATE TABLE "customer" (
  "id" BIGINT DEFAULT nextval('customer_id_seq'),
  "code" VARCHAR(32) NOT NULL,
  "name" VARCHAR(200) NOT NULL,
  "status" VARCHAR(20) DEFAULT 'active' NOT NULL,
  "id_card" VARCHAR(32),
  "region_code" VARCHAR(10),
  "created_at" TIMESTAMP NOT NULL,
  PRIMARY KEY ("id"),
  UNIQUE ("code")
);

CREATE TABLE "orders" (
  "order_id" BIGINT DEFAULT nextval('orders_order_id_seq'),
  "customer_id" BIGINT NOT NULL,
  "order_no" VARCHAR(32) NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "status" VARCHAR(20) DEFAULT 'new' NOT NULL,
  "ordered_at" TIMESTAMP NOT NULL,
  PRIMARY KEY ("order_id"),
  UNIQUE ("order_no"),
  FOREIGN KEY ("customer_id") REFERENCES "customer" ("id")
);

CREATE TABLE "order_line" (
  "line_id" BIGINT DEFAULT nextval('order_line_line_id_seq'),
  "order_id" BIGINT NOT NULL,
  "product_id" BIGINT NOT NULL,
  "product_name" VARCHAR(200),
  "unit_price" DECIMAL(18,2) NOT NULL,
  "qty" INTEGER NOT NULL,
  PRIMARY KEY ("line_id"),
  FOREIGN KEY ("order_id") REFERENCES "orders" ("order_id")
);

COMMENT ON TABLE "customer" IS '客户主数据（贴源 3NF）';

COMMENT ON COLUMN "customer"."code" IS '客户编码：全局唯一，来源 CRM';

COMMENT ON COLUMN "customer"."name" IS '客户名称';

COMMENT ON COLUMN "customer"."status" IS '客户状态';

COMMENT ON COLUMN "customer"."id_card" IS '身份证号';

COMMENT ON COLUMN "customer"."region_code" IS '所属大区编码';

COMMENT ON COLUMN "customer"."created_at" IS '创建时间';

COMMENT ON TABLE "orders" IS '订单主数据（贴源 3NF）';

COMMENT ON COLUMN "orders"."customer_id" IS '下单客户';

COMMENT ON COLUMN "orders"."order_no" IS '订单号';

COMMENT ON COLUMN "orders"."amount" IS '订单金额（含税）';

COMMENT ON COLUMN "orders"."status" IS '订单状态';

COMMENT ON COLUMN "orders"."ordered_at" IS '下单时间';

COMMENT ON TABLE "order_line" IS '订单明细（贴源 3NF，含一处传递依赖供 N3-003 判定）';

COMMENT ON COLUMN "order_line"."order_id" IS '所属订单';

COMMENT ON COLUMN "order_line"."product_id" IS '商品 ID';

COMMENT ON COLUMN "order_line"."product_name" IS '商品名称（冗余，由 product_id 决定）';

COMMENT ON COLUMN "order_line"."unit_price" IS '成交单价';

COMMENT ON COLUMN "order_line"."qty" IS '数量';
