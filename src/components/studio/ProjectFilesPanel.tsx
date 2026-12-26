import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, ChevronRight, FileAudio, Folder, FolderPlus,
  Image as ImageIcon, Layers, Plus, Search, Trash2, Upload,
} from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { filterObjectsForMode, resolveEngineMode } from '../../engine/scene/modeIsolation';

const ROOT_FOLDERS_2D = ['cenas', 'sprites', 'texturas', 'audio'] as const;
const ROOT_FOLDERS_3D = ['cenas', 'modelos', 'texturas', 'audio'] as const;

interface Props {
  compact?: boolean;
  onImportModel?: () => void;
  onAddImage2D?: () => void;
}

export function ProjectFilesPanel({ compact = false, onImportModel, onAddImage2D }: Props) {
  const project = useStudio((s) => s.project);
  const activeMaterialId = useStudio((s) => s.activeMaterialId);
  const setSelection = useStudio((s) => s.setSelection);
  const setActiveCollection = useStudio((s) => s.setActiveCollection);
  const addProjectFolder = useStudio((s) => s.addProjectFolder);
  const removeProjectFolder = useStudio((s) => s.removeProjectFolder);
  const addImageSprite = useStudio((s) => s.addImageSprite);
  const updateMaterial = useStudio((s) => s.updateMaterial);
  const [cwd, setCwd] = useState<string>('');
  const [search, setSearch] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  const imgInputRef = useRef<HTMLInputElement>(null);

  const engineMode = resolveEngineMode(project);
  const is2d = engineMode === '2d';
  const rootFolders = is2d ? ROOT_FOLDERS_2D : ROOT_FOLDERS_3D;

  useEffect(() => {
    if ((is2d && (cwd === 'modelos' || cwd.startsWith('modelos/'))) || (!is2d && (cwd === 'sprites' || cwd.startsWith('sprites/')))) {
      setCwd('');
    }
  }, [is2d, cwd]);

  const folders = useMemo(() => {
    const custom = (project?.projectFolders ?? []).filter(
      (f) => f !== 'scripts' && !f.startsWith('scripts/') && f !== 'modelos' && f !== 'sprites',
    );
    return Array.from(new Set([...rootFolders, ...custom]));
  }, [project?.projectFolders, rootFolders]);

  if (!project) return null;

  const q = search.trim().toLowerCase();

  const childFolders = folders.filter((f) => {
    if (!cwd) return !f.includes('/');
    if (!f.startsWith(`${cwd}/`)) return false;
    const rest = f.slice(cwd.length + 1);
    return rest.length > 0 && !rest.includes('/');
  }).filter((f) => !q || f.toLowerCase().includes(q));

  const modeObjects = filterObjectsForMode(project.objects, engineMode);
  const models = is2d ? [] : modeObjects.filter((o) => !o.isSprite2d && (o.kind === 'mesh' || o.kind === 'armature' || o.kind === 'group'));
  const sprites = is2d ? modeObjects.filter((o) => o.isSprite2d) : [];
  const textures = project.textures ?? [];
  const audioClips = project.audioClips ?? [];

  const handleLocalImage = (file: File | null) => {
    if (!file || !is2d) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const img = new Image();
      img.onload = () => addImageSprite(file.name, dataUrl, img.naturalWidth || img.width, img.naturalHeight || img.height);
      img.onerror = () => addImageSprite(file.name, dataUrl, 512, 512);
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
    if (imgInputRef.current) imgInputRef.current.value = '';
  };

  const triggerAddImage = () => {
    if (!is2d) return;
    if (onAddImage2D) onAddImage2D();
    else imgInputRef.current?.click();
  };

  const submitFolder = () => {
    const name = folderName.trim();
    if (!name) return;
    const target = cwd ? `${cwd}/${name}` : name;
    addProjectFolder(target);
    setFolderName('');
    setCreatingFolder(false);
  };

  const breadcrumbs = cwd ? cwd.split('/') : [];

  const showAll = Boolean(q);
  const showCenas = showAll || cwd === 'cenas';
  const showModelos = !is2d && (showAll || cwd === 'modelos');
  const showSprites = is2d && (showAll || cwd === 'sprites');
  const showTexturas = showAll || cwd === 'texturas';
  const showAudio = showAll || cwd === 'audio';

  const countForFolder = (f: string) => {
    if (f === 'cenas') return project.collections.length;
    if (f === 'modelos') return models.length;
    if (f === 'sprites') return sprites.length;
    if (f === 'texturas') return textures.length;
    if (f === 'audio') return audioClips.length;
    return folders.filter((x) => x.startsWith(`${f}/`)).length;
  };

  const hasContent =
    childFolders.length > 0
    || (showCenas && project.collections.length > 0)
    || (showModelos && models.length > 0)
    || (showSprites && sprites.length > 0)
    || (showTexturas && textures.length > 0)
    || (showAudio && audioClips.length > 0);

  return (
    <div className={`pfs-root${compact ? ' compact' : ''}`}>
      {is2d && (
        <input
          ref={imgInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => handleLocalImage(e.target.files?.[0] ?? null)}
        />
      )}

      <div className="pfs-toolbar">
        <div className="pfs-crumb">
          <button type="button" className={`pfs-crumb-btn${!cwd ? ' active' : ''}`} onClick={() => setCwd('')}>
            res://
          </button>
          {breadcrumbs.map((part, idx) => {
            const path = breadcrumbs.slice(0, idx + 1).join('/');
            return (
              <span key={path} className="pfs-crumb-seg">
                <ChevronRight size={11} />
                <button
                  type="button"
                  className={`pfs-crumb-btn${idx === breadcrumbs.length - 1 ? ' active' : ''}`}
                  onClick={() => setCwd(path)}
                >
                  {part}
                </button>
              </span>
            );
          })}
        </div>
        <div className="pfs-actions">
          <button
            type="button"
            className="btn tiny"
            title="Nova pasta em res://"
            onClick={() => setCreatingFolder((v) => !v)}
          >
            <FolderPlus size={11} />{!compact && <span> Pasta</span>}
          </button>
          {is2d && (
            <button
              type="button"
              className="btn tiny"
              title="Importar imagem / sprite 2D"
              onClick={triggerAddImage}
            >
              <ImageIcon size={11} />{!compact && <span> Imagem</span>}
            </button>
          )}
          {!is2d && onImportModel && (
            <button
              type="button"
              className="btn tiny"
              title="Importar modelo 3D (GLB, GLTF, OBJ, FBX)"
              onClick={onImportModel}
            >
              <Upload size={11} />{!compact && <span> Modelo</span>}
            </button>
          )}
        </div>
      </div>

      <div className="pfs-search-row">
        <Search size={11} />
        <input
          className="pfs-search-input"
          placeholder="Buscar arquivos e pastas…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {creatingFolder && (
        <form
          className="pfs-new-folder"
          onSubmit={(e) => { e.preventDefault(); submitFolder(); }}
        >
          <FolderPlus size={12} />
          <input
            autoFocus
            className="pfs-folder-input"
            placeholder="Nome da pasta…"
            value={folderName}
            onChange={(e) => setFolderName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setCreatingFolder(false); }}
          />
          <button type="submit" className="btn tiny primary">Criar</button>
        </form>
      )}

      <div className="pfs-list">
        {childFolders.map((f) => {
          const label = f.includes('/') ? f.split('/').pop()! : f;
          const isSystem = (rootFolders as readonly string[]).includes(f);
          return (
            <div
              key={f}
              className="pfs-item folder"
              onClick={() => setCwd(f)}
              title={`Abrir res://${f}/`}
            >
              <Folder size={13} className="pfs-ico-folder" />
              <span className="pfs-name">{label}/</span>
              <span className="pfs-count">{countForFolder(f)}</span>
              {!isSystem && (
                <button
                  type="button"
                  className="mini pfs-del"
                  title="Remover pasta"
                  onClick={(e) => { e.stopPropagation(); removeProjectFolder(f); }}
                >
                  <Trash2 size={10} />
                </button>
              )}
            </div>
          );
        })}

        {showCenas && project.collections.filter((c) => !q || c.name.toLowerCase().includes(q)).map((c) => (
          <div
            key={c.id}
            className="pfs-item"
            onClick={() => setActiveCollection(c.id)}
            title="Clique para ativar esta coleção/cena"
          >
            <Layers size={13} className="pfs-ico-scene" />
            <span className="pfs-name">{c.name}.scene</span>
            <span className="pfs-meta">{modeObjects.filter((o) => o.collectionId === c.id).length} obj</span>
          </div>
        ))}

        {showModelos && models.filter((m) => !q || m.name.toLowerCase().includes(q)).map((m) => (
          <div
            key={m.id}
            className="pfs-item"
            onClick={() => setSelection([m.id])}
            title="Clique para selecionar na cena 3D"
          >
            <Box size={13} className="pfs-ico-model" />
            <span className="pfs-name">{m.name}</span>
            <span className="pfs-meta">{m.kind === 'armature' ? 'rig' : '3D'}</span>
          </div>
        ))}

        {showSprites && sprites.filter((s) => !q || s.name.toLowerCase().includes(q)).map((s) => (
          <div
            key={s.id}
            className="pfs-item"
            onClick={() => setSelection([s.id])}
            title="Sprite / Imagem 2D — clique para selecionar"
          >
            <ImageIcon size={13} className="pfs-ico-sprite" />
            <span className="pfs-name">{s.name}</span>
            <span className="pfs-meta">2D</span>
          </div>
        ))}

        {showTexturas && textures.filter((t) => !q || t.name.toLowerCase().includes(q)).map((t) => (
          <div
            key={t.id}
            className="pfs-item"
            onClick={() => {
              if (is2d) {
                addImageSprite(t.name, t.dataUrl, t.width, t.height);
              } else {
                const matId = activeMaterialId ?? project.materials[0]?.id;
                if (matId) updateMaterial(matId, { textureId: t.id }, false);
              }
            }}
            title={is2d ? 'Clique para inserir esta imagem na cena 2D' : 'Clique para aplicar textura ao material ativo'}
          >
            <img src={t.dataUrl} alt="" className="pfs-thumb" />
            <span className="pfs-name">{t.name}</span>
            <span className="pfs-meta"><Plus size={9} /> {is2d ? 'cena' : 'mat'}</span>
          </div>
        ))}

        {showAudio && audioClips.filter((a) => !q || a.name.toLowerCase().includes(q)).map((a) => (
          <div key={a.id} className="pfs-item" title="Áudio">
            <FileAudio size={13} className="pfs-ico-audio" />
            <span className="pfs-name">{a.name}</span>
            <span className="pfs-meta">{a.duration.toFixed(1)}s</span>
          </div>
        ))}

        {!hasContent && (
          <div className="pfs-empty">
            {is2d && cwd === 'sprites' ? (
              <button type="button" className="btn small" onClick={triggerAddImage}>
                <ImageIcon size={12} /> Adicionar imagem 2D
              </button>
            ) : !is2d && cwd === 'modelos' && onImportModel ? (
              <button type="button" className="btn small" onClick={onImportModel}>
                <Upload size={12} /> Importar modelo 3D
              </button>
            ) : (
              <span>Pasta vazia.</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
