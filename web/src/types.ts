/**
 * 前端共享的最小类型（不依赖 zustand / React）。
 *
 * 为什么单独一个文件：`tests/` 的 node:test 会 import `store-merge.ts`，而
 * `tsconfig.test.json` 的 program 会把 type-only import 的目标文件一起拉进来 ——
 * 若 `store-merge.ts` 直接 `import type … from "./store.ts"`，CI（没有
 * `web/node_modules`）里就会因为解析不到 zustand 而把 `store.ts` 的 `create()`
 * 退化成 any，触发一串 TS7006。类型放这里，测试网就与前端依赖解耦；
 * `store.ts` 反向 import 并 re-export，组件侧 import 路径不变。
 */

/** 单个 DSL 文件的 draft buffer */
export interface FileBuffer {
  /** 当前 buffer（编辑即脏） */
  text: string;
  /** 上次 save 成功时的文本 */
  savedText: string;
}

/** model.yaml 的 draft buffer（设置面板编辑，save 走同一条写盘路径） */
export interface ManifestBuffer {
  /** 清单文件键；工程内为 model.yaml，save 直接回传 */
  path: string;
  /** 设置面板 textarea 当前文本 */
  text: string;
  /** 上次 ready / save 时的文本 */
  savedText: string;
}

/** 提案处理结果（Apply / Discard 后按钮消失，显示结果） */
export type ProposalOutcome = "applied" | "discarded";
