CREATE TABLE `customer` (
  `id` bigint PRIMARY KEY AUTO_INCREMENT,
  `code` varchar(32) UNIQUE NOT NULL,
  `name` varchar(200) NOT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'active',
  `id_card` varchar(32),
  `region_code` varchar(10),
  `created_at` timestamp NOT NULL
);

CREATE TABLE `orders` (
  `order_id` bigint PRIMARY KEY AUTO_INCREMENT,
  `customer_id` bigint NOT NULL,
  `order_no` varchar(32) UNIQUE NOT NULL,
  `amount` decimal(18,2) NOT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'new',
  `ordered_at` timestamp NOT NULL
);

CREATE TABLE `order_line` (
  `line_id` bigint PRIMARY KEY AUTO_INCREMENT,
  `order_id` bigint NOT NULL,
  `product_id` bigint NOT NULL,
  `product_name` varchar(200),
  `unit_price` decimal(18,2) NOT NULL,
  `qty` int NOT NULL
);

ALTER TABLE `customer` COMMENT = '客户主数据（贴源 3NF）';

ALTER TABLE `orders` COMMENT = '订单主数据（贴源 3NF）';

ALTER TABLE `order_line` COMMENT = '订单明细（贴源 3NF，含一处传递依赖供 N3-003 判定）';

ALTER TABLE `orders` ADD FOREIGN KEY (`customer_id`) REFERENCES `customer` (`id`);

ALTER TABLE `order_line` ADD FOREIGN KEY (`order_id`) REFERENCES `orders` (`order_id`);
