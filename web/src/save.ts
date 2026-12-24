/** 保存全部脏文件（DBML buffer + model.yaml 设置面板）的唯一入口；TopBar 与 Cmd/Ctrl+S 共用。 */
import { dirtyPaths, hasUnsavedChanges, useStore } from "./store.ts";
import { send } from "./ws.ts";

export function saveAllDirty(): void {
  const state = useStore.getState();
  if (state.phase !== "studio") return;
  for (const path of dirtyPaths(state.files)) {
    const buf = state.files[path];
    if (buf) send({ type: "save", path, text: buf.text });
  }
  if (state.manifest && state.manifest.text !== state.manifest.savedText) {
    send({ type: "save", path: state.manifest.path, text: state.manifest.text });
  }
}

export function hasDirtyFiles(): boolean {
  const state = useStore.getState();
  return hasUnsavedChanges(state.files, state.manifest);
}
