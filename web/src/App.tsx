/** 三栏画布界面：顶栏 + 左 DSL 编辑 | 中画布 | 右 chat */
import { useCallback, useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { CanvasPane } from "./components/CanvasPane.tsx";
import { ChatPane } from "./components/ChatPane.tsx";
import { DslPane } from "./components/DslPane.tsx";
import { Splitter, MIN_DSL_WIDTH } from "./components/Splitter.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { useWs } from "./hooks/useWs.ts";

/** DSL 栏最大宽度 = 视口宽度的 50% */
const MAX_FRACTION = 0.5;

const maxWidth = (): number => Math.floor(window.innerWidth * MAX_FRACTION);
const clamp = (w: number): number => Math.min(Math.max(w, MIN_DSL_WIDTH), maxWidth());

export default function App() {
  useWs();
  // 当前宽度 = 最小宽度；拖分隔条或方向键调整，clamp 到 [MIN, 视口 50%]
  const [dslWidth, setDslWidth] = useState(MIN_DSL_WIDTH);
  const resize = useCallback((delta: number): void => {
    setDslWidth((w) => clamp(w + delta));
  }, []);
  // 视口变化时重新 clamp（窗口缩小不越 50% 上限）
  useEffect(() => {
    const onResize = (): void => setDslWidth((w) => clamp(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return (
    <div className="app">
      <TopBar />
      <main
        className="app-main"
        style={{ "--dsl-w": `${dslWidth}px` } as CSSProperties}
      >
        <section className="pane pane-dsl">
          <DslPane />
        </section>
        <Splitter onResize={resize} />
        <section className="pane pane-canvas">
          <CanvasPane />
        </section>
        <section className="pane pane-chat">
          <ChatPane />
        </section>
      </main>
    </div>
  );
}