-- govio-model · trino DDL（生成物，勿手改；真源 = DBML + metadata）

CREATE TABLE "public"."customer" (
  "id" BIGINT COMMENT '客户代理主键（无业务含义）',
  "tenant_id" BIGINT NOT NULL,
  "code" VARCHAR(32) NOT NULL COMMENT '原生注释 | 客户编码',
  "status" VARCHAR DEFAULT 'created' NOT NULL COMMENT '客户状态',
  "profile" VARCHAR COMMENT '画像原文',
  "created_at" TIMESTAMP NOT NULL COMMENT '创建时间'
)
COMMENT '客户主数据 | 客户主数据（3NF 贴源）';

CREATE TABLE "public"."order_item" (
  "customer_id" BIGINT NOT NULL COMMENT '所属客户',
  "seq_no" INTEGER NOT NULL COMMENT '行号',
  "amount" DECIMAL(18,2) NOT NULL COMMENT '行金额',
  "remark" VARCHAR(400)
);
