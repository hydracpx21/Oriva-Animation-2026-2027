import { useMemo, useState } from 'react';
import type { ActionData, ArmatureData, HumanoidBoneSlot, SceneObject } from '../../../types';
import {
  HUMANOID_SLOT_SPECS,
  ensureHumanoidAvatar,
} from '../../../engine/rig/humanoidAvatar';
import { useStudio } from '../../../store/studioStore';
import { SelectField } from '../../ui/controls';
import { PrismIcons } from '../../ui/PrismIcons';

interface Props {
  targetObj: SceneObject;
  armature: ArmatureData;
  actions: ActionData[];
  sceneObjects: SceneObject[];
}

const SLOT_GROUPS: Array<{ id: string; label: string }> = [
  { id: 'core', label: 'Núcleo & Cabeça' },
  { id: 'left_arm', label: 'Braço Esquerdo' },
  { id: 'right_arm', label: 'Braço Direito' },
  { id: 'left_leg', label: 'Perna Esquerda' },
  { id: 'right_leg', label: 'Perna Direita' },
  { id: 'left_fingers', label: 'Dedos Esq. (15 falanges)' },
  { id: 'right_fingers', label: 'Dedos Dir. (15 falanges)' },
];

export function MecanimAvatarTab({ targetObj, armature, actions, sceneObjects }: Props) {
  const autoBuildArmatureAvatar = useStudio((s) => s.autoBuildArmatureAvatar);
  const setArmatureAvatar = useStudio((s) => s.setArmatureAvatar);
  const retargetClipToArmature = useStudio((s) => s.retargetClipToArmature);
  const setBone = useStudio((s) => s.setBone);

  const avatar = useMemo(() => ensureHumanoidAvatar(armature), [armature]);
  const [groupFilter, setGroupFilter] = useState<string>('core');
  const [srcActionId, setSrcActionId] = useState<string>(actions[0]?.id ?? '');
  const [srcArmId, setSrcArmId] = useState<string>('');
  const [mirrorRetarget, setMirrorRetarget] = useState(false);
  const [retargetName, setRetargetName] = useState('');

  const boneOptions = useMemo(
    () => [
      { value: '', label: '— Não mapeado —' },
      ...armature.bones.map((b) => ({ value: b.id, label: b.name })),
    ],
    [armature.bones],
  );

  const otherArmatures = useMemo(
    () => sceneObjects.filter((o) => o.kind === 'armature' && o.armature),
    [sceneObjects],
  );

  const specs = useMemo(
    () => HUMANOID_SLOT_SPECS.filter((s) => s.group === groupFilter),
    [groupFilter],
  );

  const mappedCount = useMemo(
    () => Object.values(avatar.boneMap).filter(Boolean).length,
    [avatar.boneMap],
  );

  return (
    <div className="mecanim-workspace">
      <div className="mecanim-grid-2">
        {/* Left Card: Avatar Mapping & Validation */}
        <div className="mecanim-card">
          <div className="mecanim-card-head">
            <div className="row" style={{ gap: 8 }}>
              <PrismIcons.PersonRig size={14} style={{ color: 'var(--accent)' }} />
              <strong>Humanoid Avatar</strong>
              <span className={`mecanim-badge ${avatar.validated ? 'ok' : 'warn'}`}>
                {avatar.validated ? 'Válido' : `${avatar.missingRequired.length} pendente(s)`}
              </span>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn small primary"
                onClick={() => autoBuildArmatureAvatar(targetObj.id)}
              >
                <PrismIcons.Refresh size={11} /> Auto-Mapear
              </button>
            </div>
          </div>

          <div className="mecanim-meta-row">
            <span>Perfil: <b>{avatar.profileName}</b></span>
            <span>Ossos mapeados: <b>{mappedCount}/54</b></span>
            <span>Altura: <b>{avatar.skeletonHeight.toFixed(2)}m</b></span>
            <label className="row" style={{ gap: 6, marginLeft: 'auto', cursor: 'pointer' }}>
              <span style={{ fontSize: 11, color: 'var(--muted)' }}>Ativar Avatar</span>
              <input
                type="checkbox"
                checked={avatar.enabled}
                onChange={(e) => setArmatureAvatar(targetObj.id, { enabled: e.target.checked })}
              />
            </label>
          </div>

          {!avatar.validated && avatar.missingRequired.length > 0 && (
            <div className="mecanim-warn-box">
              Obrigatórios pendentes: {avatar.missingRequired.join(', ')}
            </div>
          )}

          <div className="mecanim-pill-bar">
            {SLOT_GROUPS.map((g) => (
              <button
                key={g.id}
                type="button"
                className={`mecanim-pill${groupFilter === g.id ? ' active' : ''}`}
                onClick={() => setGroupFilter(g.id)}
              >
                {g.label}
              </button>
            ))}
          </div>

          <div className="mecanim-slot-list">
            {specs.map((spec) => {
              const mappedId = avatar.boneMap[spec.slot] ?? '';
              return (
                <div
                  key={spec.slot}
                  className="mecanim-slot-row"
                  onClick={() => { if (mappedId) setBone(mappedId); }}
                >
                  <div className="mecanim-slot-name">
                    <span>{spec.label}</span>
                    {spec.required && <span className="mecanim-req">*</span>}
                  </div>
                  <SelectField
                    size="sm"
                    style={{ flex: 1, minWidth: 130 }}
                    value={mappedId}
                    options={boneOptions}
                    onChange={(boneId) => {
                      const nextMap = { ...avatar.boneMap };
                      if (boneId) nextMap[spec.slot] = boneId;
                      else delete nextMap[spec.slot];
                      setArmatureAvatar(targetObj.id, { boneMap: nextMap });
                      if (boneId) setBone(boneId);
                    }}
                  />
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Card: Cross-Skeleton Humanoid Retargeting */}
        <div className="mecanim-card">
          <div className="mecanim-card-head">
            <div className="row" style={{ gap: 8 }}>
              <PrismIcons.FlipHorizontal size={14} style={{ color: 'var(--accent-2)' }} />
              <strong>Retargeting Humanoid (Entre Rigs)</strong>
            </div>
          </div>

          <p className="muted" style={{ fontSize: 11.5, lineHeight: 1.45, margin: '4px 0 10px' }}>
            Transfere qualquer clipe de animação (Mixamo, Unreal, PRISM, FBX/GLTF) preservando orientação mundial
            e escalando translação do quadril proporcionalmente ao tamanho deste esqueleto.
          </p>

          <div className="mecanim-form">
            <label className="mecanim-field">
              <span>Clipe de Origem</span>
              <SelectField
                size="sm"
                value={srcActionId}
                options={actions.map((a) => ({ value: a.id, label: a.name }))}
                onChange={(v) => setSrcActionId(v)}
              />
            </label>

            <label className="mecanim-field">
              <span>Esqueleto de Origem (opcional · auto-detecta pelo clipe)</span>
              <SelectField
                size="sm"
                value={srcArmId}
                options={[
                  { value: '', label: 'Detectar automaticamente' },
                  ...otherArmatures.map((a) => ({ value: a.id, label: a.name })),
                ]}
                onChange={(v) => setSrcArmId(v)}
              />
            </label>

            <label className="mecanim-field">
              <span>Nome do novo clipe (opcional)</span>
              <input
                className="input"
                placeholder="Ex: Idle_Retarget"
                value={retargetName}
                onChange={(e) => setRetargetName(e.target.value)}
              />
            </label>

            <label className="row" style={{ gap: 8, fontSize: 11.5, cursor: 'pointer', marginTop: 2 }}>
              <input
                type="checkbox"
                checked={mirrorRetarget}
                onChange={(e) => setMirrorRetarget(e.target.checked)}
              />
              <span>Espelhar movimentação esquerda ↔ direita (Mirror)</span>
            </label>

            <button
              type="button"
              className="btn primary"
              style={{ marginTop: 8 }}
              disabled={!srcActionId}
              onClick={() => {
                if (!srcActionId) return;
                retargetClipToArmature(
                  srcActionId,
                  targetObj.id,
                  srcArmId || null,
                  mirrorRetarget,
                  retargetName.trim() || undefined,
                );
                setRetargetName('');
              }}
            >
              <PrismIcons.Check size={13} /> Retargetar Clipe para {targetObj.name}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
