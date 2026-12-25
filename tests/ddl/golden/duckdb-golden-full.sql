-- govio-model · duckdb DDL（生成物，勿手改；真源 = DBML + metadata）

CREATE TYPE "order_status" AS ENUM ('created', 'paid', 'closed');

CREATE SEQUENCE "customer_id_seq" START 1;

CREATE TABLE "customer" (
  "id" BIGINT DEFAULT nextval('customer_id_seq'),
  "tenant_id" BIGINT NOT NULL,
  "code" VARCHAR(32) NOT NULL,
  "status" "order_status" DEFAULT 'created' NOT NULL,
  "profile" VARCHAR,
  "created_at" TIMESTAMP NOT NULL,
  PRIMARY KEY ("id"),
  UNIQUE ("tenant_id", "code")
);

CREATE TABLE "order_item" (
  "customer_id" BIGINT NOT NULL,
  "seq_no" INTEGER NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "remark" VARCHAR(400),
  PRIMARY KEY ("customer_id", "seq_no"),
  FOREIGN KEY ("customer_id") REFERENCES "customer" ("id")
);

CREATE INDEX "ix_status" ON "customer" ("status");

COMMENT ON TABLE "customer" IS '客户主数据 | 客户主数据（3NF 贴源）';

COMMENT ON COLUMN "customer"."id" IS '客户代理主键（无业务含义）';

COMMENT ON COLUMN "customer"."code" IS '原生注释 | 客户编码';

COMMENT ON COLUMN "customer"."status" IS '客户状态';

COMMENT ON COLUMN "customer"."profile" IS '画像原文';

COMMENT ON COLUMN "customer"."created_at" IS '创建时间';

COMMENT ON COLUMN "order_item"."customer_id" IS '所属客户';

COMMENT ON COLUMN "order_item"."seq_no" IS '行号';

COMMENT ON COLUMN "order_item"."amount" IS '行金额';
