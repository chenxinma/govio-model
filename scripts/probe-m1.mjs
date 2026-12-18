// M1 实现路径探针：三个决定架构的问题
import { ModelExporter, Parser, importer } from "@dbml/core";

const p = new Parser();

// Q1: 能否导出回 dbml（决定「类型归一」是否可以在模型层做后重新序列化）
const db = p.parse('Table t {\n id bigint [pk]\n code VARCHAR(32)\n}\n', "dbmlv2");
for (const target of ["dbml", "dbmlv2", "json", "postgres"]) {
  try {
    const out = ModelExporter.export(db, target);
    console.log(`Q1 export('${target}') OK  ->`, String(out).slice(0, 90).replace(/\n/g, "\\n"));
  } catch (e) {
    console.log(`Q1 export('${target}') FAIL ->`, String(e?.message || e.diags?.[0]?.message || e).slice(0, 90));
  }
}

// Q2: 类型大小写是否就是引号缺陷的根因
const upper = p.parse('Table t {\n code VARCHAR(32)\n}\n', "dbmlv2");
const lower = p.parse('Table t {\n code varchar(32)\n}\n', "dbmlv2");
const typeOf = (d) => JSON.parse(ModelExporter.export(d, "json", { isNormalized: false })).schemas[0].tables[0].fields[0].type;
console.log("\nQ2 大写 type:", JSON.stringify(typeOf(upper)), "\n   -> pg:", ModelExporter.export(upper, "postgres").split("\n")[1].trim());
console.log("Q2 小写 type:", JSON.stringify(typeOf(lower)), "\n   -> pg:", ModelExporter.export(lower, "postgres").split("\n")[1].trim());

// Q3: 能否原地改模型的 type_name（决定归一 pass 是「改模型」还是「改文本」）
try {
  const j = JSON.parse(ModelExporter.export(upper, "json", { isNormalized: false }));
  const f = j.schemas[0].tables[0].fields[0];
  const before = f.type.type_name;
  f.type.type_name = before.toLowerCase();
  // 改的是 JSON 副本，不是 database 对象；试试改 database 对象本身
  const tbl = upper.schemas?.[0]?.tables?.[0] ?? null;
  console.log("\nQ3 database 对象可直接遍历吗:", tbl ? "有 schemas[0].tables" : "无（形状：" + Object.keys(upper).join(",") + "）");
  if (tbl) {
    const fld = tbl.fields[0];
    console.log("Q3 field 形状:", Object.keys(fld).join(","));
    console.log("Q3 field.type 形状:", fld.type ? Object.keys(fld.type).join(",") : typeof fld.type);
    if (fld.type && "typeName" in fld.type) {
      fld.type.typeName = "varchar(32)";
      console.log("Q3 改 typeName 后 pg:", ModelExporter.export(upper, "postgres").split("\n")[1].trim());
    }
  }
} catch (e) {
  console.log("\nQ3 FAIL:", String(e?.message).slice(0, 200));
}

// Q4: 逆向产出的 DBML 文本里类型长什么样（归一 pass 的输入）
const rev = importer.import("CREATE TABLE c (id BIGSERIAL PRIMARY KEY, code VARCHAR(32), amt NUMERIC(18,2), ts TIMESTAMP);", "postgres");
console.log("\nQ4 逆向 DBML:\n" + rev);
