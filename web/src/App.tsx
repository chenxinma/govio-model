/** 应用外壳：按 phase 显示欢迎页 / 加载中 / 三栏工作台；全局 Cmd+S 与 beforeunload 拦截。 */
import { useCallback, useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { CanvasPane } from "./components/CanvasPane.tsx";
import { ChatPane } from "./components/ChatPane.tsx";
import { DslPane } from "./components/DslPane.tsx";
import { NewProjectModal } from "./components/NewProjectModal.tsx";
import { PasteDbmlModal } from "./components/PasteDbmlModal.tsx";
import { ProjectSettings } from "./components/ProjectSettings.tsx";
import { ReverseSourceModal } from "./components/ReverseSourceModal.tsx";
import { Splitter, MIN_DSL_WIDTH } from "./components/Splitter.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { WelcomeScreen } from "./components/WelcomeScreen.tsx";
import { useWs } from "./hooks/useWs.ts";
import { hasDirtyFiles, saveAllDirty } from "./save.ts";
import { useStore } from "./store.ts";

/** DSL 栏最大宽度 = 视口宽度的 50% */
const MAX_FRACTION = 0.5;
/** 右栏 chat 固定宽度与分隔条宽度（与 styles.css 的 grid-template-columns 保持一致） */
const CHAT_WIDTH = 360;
const SPLITTER_WIDTH = 6;

const maxWidth = (): number => Math.floor(window.innerWidth * MAX_FRACTION);
const clamp = (w: number): number => Math.min(Math.max(w, MIN_DSL_WIDTH), maxWidth());
/** 默认宽度：DSL 栏与画布栏等宽（扣除 chat 固定宽与分隔条后平分） */
const defaultDslWidth = (): number =>
  clamp(Math.round((window.innerWidth - CHAT_WIDTH - SPLITTER_WIDTH) / 2));

export default function App() {
  useWs();
  const phase = useStore((s) => s.phase);
  const pendingProject = useStore((s) => s.pendingProject);
  const newProjectOpen = useStore((s) => s.newProjectOpen);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const pasteOpen = useStore((s) => s.pasteOpen);
  const reverseOpen = useStore((s) => s.reverseOpen);
  // 默认 DSL 栏与画布栏等宽；拖分隔条或方向键调整，clamp 到 [MIN, 视口 50%]
  const [dslWidth, setDslWidth] = useState(defaultDslWidth);
  const resize = useCallback((delta: number): void => {
    setDslWidth((w) => clamp(w + delta));
  }, []);

  // 视口变化时重新 clamp（窗口缩小不越 50% 上限）
  useEffect(() => {
    const onResize = (): void => setDslWidth((w) => clamp(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Cmd/Ctrl + S 保存全部脏文件；beforeunload 拦截未保存改动
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "s") return;
      if (useStore.getState().phase !== "studio") return;
      e.preventDefault();
      saveAllDirty();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent): void => {
      if (!hasDirtyFiles()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, []);

  if (phase !== "studio") {
    return (
      <div className="app">
        {phase === "loading" ? (
          <div className="loading-screen">
            <div className="loading-card">
              <div className="loading-title t-serif">
                {pendingProject?.kind === "open" ? "正在打开工程…" : "正在创建工程…"}
              </div>
              <div className="loading-sub t-caption t-subtle">
                {pendingProject?.label ?? ""}
              </div>
            </div>
          </div>
        ) : (
          <WelcomeScreen />
        )}
        {newProjectOpen && <NewProjectModal />}
        {settingsOpen && <ProjectSettings />}
        {pasteOpen && <PasteDbmlModal />}
        {reverseOpen && <ReverseSourceModal />}
      </div>
    );
  }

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
      {newProjectOpen && <NewProjectModal />}
      {settingsOpen && <ProjectSettings />}
      {pasteOpen && <PasteDbmlModal />}
      {reverseOpen && <ReverseSourceModal />}
    </div>
  );
}
