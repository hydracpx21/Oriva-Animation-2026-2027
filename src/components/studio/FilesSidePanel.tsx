import { Folder } from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { filterObjectsForMode, resolveEngineMode } from '../../engine/scene/modeIsolation';
import { ProjectFilesPanel } from './ProjectFilesPanel';

interface Props {
  onImportModel?: () => void;
  onAddImage2D?: () => void;
}

export function FilesSidePanel({ onImportModel, onAddImage2D }: Props) {
  const project = useStudio((s) => s.project);
  if (!project) return null;

  const engineMode = resolveEngineMode(project);
  const modeObjects = filterObjectsForMode(project.objects, engineMode);
  const modeFolderCount = 4 + (project.projectFolders ?? []).filter((f) => f !== 'scripts' && !f.startsWith('scripts/')).length;
  const totalFiles =
    modeFolderCount
    + modeObjects.length
    + (project.textures?.length ?? 0)
    + (project.audioClips?.length ?? 0);

  return (
    <div className="panel files-side-panel" aria-label="Arquivos do Projeto">
      <div className="panel-head files-side-head">
        <span className="panel-head-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Folder size={13} style={{ color: 'var(--accent-2)' }} /> Arquivos
        </span>
        <span className="spacer" />
        <span className="panel-head-meta">res:// · {totalFiles}</span>
      </div>
      <div className="files-side-body">
        <ProjectFilesPanel onImportModel={onImportModel} onAddImage2D={onAddImage2D} />
      </div>
    </div>
  );
}
