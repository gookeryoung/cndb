/**
 * 白板沙箱编辑子应用入口（ADR 0203 P2b）。
 *
 * 职责边界（D7）：**只**负责把场景画出来并让用户改，不直连 API、不持有 token、
 * 不读宿主 DOM。所有读写都经 `postMessage` 与宿主约定（见 `src/protocol.ts`）。
 */
import './compat'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import SceneEditor from './SceneEditor'

const root = document.getElementById('root')
if (!root) throw new Error('scene-app: #root 缺失')
createRoot(root).render(
  <StrictMode>
    <SceneEditor />
  </StrictMode>,
)
