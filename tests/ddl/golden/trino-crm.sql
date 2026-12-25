-- govio-model · trino DDL（生成物，勿手改；真源 = DBML + metadata）

CREATE TABLE "public"."customer" (
  "id" BIGINT,
  "code" VARCHAR(32) NOT NULL COMMENT '客户编码：全局唯一，来源 CRM',
  "name" VARCHAR(200) NOT NULL COMMENT '客户名称',
  "status" VARCHAR(20) DEFAULT 'active' NOT NULL COMMENT '客户状态',
  "id_card" VARCHAR(32) COMMENT '身份证号',
  "region_code" VARCHAR(10) COMMENT '所属大区编码',
  "created_at" TIMESTAMP NOT NULL COMMENT '创建时间'
)
COMMENT '客户主数据（贴源 3NF）';

CREATE TABLE "public"."order_line" (
  "line_id" BIGINT,
  "order_id" BIGINT NOT NULL COMMENT '所属订单',
  "product_id" BIGINT NOT NULL COMMENT '商品 ID',
  "product_name" VARCHAR(200) COMMENT '商品名称（冗余，由 product_id 决定）',
  "unit_price" DECIMAL(18,2) NOT NULL COMMENT '成交单价',
  "qty" INTEGER NOT NULL COMMENT '数量'
)
COMMENT '订单明细（贴源 3NF，含一处传递依赖供 N3-003 判定）';

CREATE TABLE "public"."orders" (
  "order_id" BIGINT,
  "customer_id" BIGINT NOT NULL COMMENT '下单客户',
  "order_no" VARCHAR(32) NOT NULL COMMENT '订单号',
  "amount" DECIMAL(18,2) NOT NULL COMMENT '订单金额（含税）',
  "status" VARCHAR(20) DEFAULT 'new' NOT NULL COMMENT '订单状态',
  "ordered_at" TIMESTAMP NOT NULL COMMENT '下单时间'
)
COMMENT '订单主数据（贴源 3NF）';
