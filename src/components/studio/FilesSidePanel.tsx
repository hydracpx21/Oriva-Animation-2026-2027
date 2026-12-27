import { useEffect, useState } from 'react';
import { Folder } from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { useT } from '../../i18n/useT';
import { countFsEntries, subscribeProjectFs } from '../../storage/orviaFsClient';
import { ProjectFilesPanel } from './ProjectFilesPanel';

interface Props {
  onImportModel?: () => void;
  onAddImage2D?: () => void;
}

export function FilesSidePanel({ onImportModel, onAddImage2D }: Props) {
  const project = useStudio((s) => s.project);
  const t = useT();
  const [diskCount, setDiskCount] = useState<number | null>(null);

  useEffect(() => {
    setDiskCount(null);
    if (!project?.id) return;
    return subscribeProjectFs((id, entries) => {
      if (id === project.id) setDiskCount(countFsEntries(entries));
    });
  }, [project?.id]);

  if (!project) return null;

  return (
    <div className="panel files-side-panel" aria-label={t('filesTitle')}>
      <div className="panel-head files-side-head">
        <span className="panel-head-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Folder size={13} style={{ color: 'var(--accent-2)' }} /> {t('filesTitle')}
        </span>
        <span className="spacer" />
        <span className="panel-head-meta">
          res://{diskCount !== null ? ` · ${diskCount}` : ''}
        </span>
      </div>
      <div className="files-side-body">
        <ProjectFilesPanel onImportModel={onImportModel} onAddImage2D={onAddImage2D} />
      </div>
    </div>
  );
}
