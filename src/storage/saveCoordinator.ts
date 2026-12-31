import { extensionManager } from '../engine/extensions/extensionManager';
import { captureThumbnail } from '../engine/render/bridge';
import { flushSettingsToDisk } from '../settings/settingsStore';
import { useStudio } from '../store/studioStore';
import { saveProject } from './projectStorage';

export interface SaveParticipant {
  /** Label shown in error/status summaries. */
  label: string;
  /** True when the participant holds unsaved edits separate from the main project store. */
  hasDirty: () => boolean;
  /** Persist this participant's edits and throw on failure. */
  save: () => Promise<void>;
}

const participants = new Map<string, SaveParticipant>();
let inFlightPromise: Promise<SaveRunResult> | null = null;

export function registerSaveParticipant(id: string, participant: SaveParticipant): () => void {
  participants.set(id, participant);
  return () => {
    if (participants.get(id) === participant) {
      participants.delete(id);
    }
  };
}

export interface SaveRunResult {
  ok: boolean;
  savedProject: boolean;
  savedFiles: string[];
  savedSettings: boolean;
  projectName?: string;
  error?: string;
}

async function runSave(includeAll: boolean): Promise<SaveRunResult> {
  const st = useStudio.getState();
  const savedFiles: string[] = [];
  let savedProject = false;
  let savedSettings = false;
  const project = st.project;

  st.setSaving(true);
  try {
    // 1. Flush dirty open editors/participants first (e.g., ProjectFilesPanel file editor)
    for (const participant of participants.values()) {
      if (participant.hasDirty()) {
        await participant.save();
        savedFiles.push(participant.label);
      }
    }

    // 2. Save active project + snapshot + thumbnail to IndexedDB, disk (.orvia/.oscene/.omodel/.omat/.obp/.cfg), and folder handle
    const latestState = useStudio.getState();
    const targetProject = latestState.project;
    if (targetProject) {
      const targetRevision = latestState.revision;
      const thumb = await captureThumbnail(640, 360).catch(() => undefined);
      const meta = await saveProject(targetProject, thumb);
      useStudio.getState().markSaved(targetRevision, meta.updatedAt);
      const { useCollab } = await import('../store/collabStore');
      const collab = useCollab.getState();
      if (collab.team && collab.token && collab.canLocalSave()) {
        await collab.saveProjectToCloud(false);
      }
      useStudio.getState().log(
        includeAll ? 'Tudo salvo (projeto, arquivos e configurações).' : 'Projeto salvo com segurança.',
      );
      extensionManager.emitEvent('onSave', { projectId: targetProject.id, name: targetProject.name });
      savedProject = true;
    }

    // 3. When saving all, also flush engine settings directly to localStorage + data/settings.json
    if (includeAll) {
      await flushSettingsToDisk();
      savedSettings = true;
    }

    return {
      ok: true,
      savedProject,
      savedFiles,
      savedSettings,
      projectName: targetProject?.name ?? project?.name,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Não foi possível salvar.';
    useStudio.getState().log(`Erro ao salvar: ${message}`);
    return {
      ok: false,
      savedProject,
      savedFiles,
      savedSettings,
      projectName: project?.name,
      error: message,
    };
  } finally {
    useStudio.getState().setSaving(false);
  }
}

export function executeSave(options?: { all?: boolean }): Promise<SaveRunResult> {
  const includeAll = Boolean(options?.all);
  if (inFlightPromise) {
    return inFlightPromise.then(() => runSave(includeAll));
  }
  const p = runSave(includeAll).finally(() => {
    if (inFlightPromise === p) inFlightPromise = null;
  });
  inFlightPromise = p;
  return p;
}

export function hasAnyUnsavedChanges(): boolean {
  if (useStudio.getState().dirty) return true;
  for (const participant of participants.values()) {
    if (participant.hasDirty()) return true;
  }
  return false;
}
