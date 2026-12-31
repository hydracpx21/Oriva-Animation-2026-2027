import { useMemo, useState } from 'react';
import type {
  AimConstraintData,
  AnimationRiggingData,
  ArmatureData,
  HandFingerPoseData,
  SceneObject,
  TwoBoneIKConstraintData,
  Vec3,
} from '../../../types';
import {
  createDefaultAnimationRigging,
  createDefaultTwoBoneIKFromAvatar,
  ensureHumanoidAvatar,
} from '../../../engine/rig/humanoidAvatar';
import { useStudio } from '../../../store/studioStore';
import { uid } from '../../../lib/utils';
import { SelectField } from '../../ui/controls';
import { PrismIcons } from '../../ui/PrismIcons';

interface Props {
  targetObj: SceneObject;
  armature: ArmatureData;
  sceneObjects: SceneObject[];
}

type HandSide = 'left' | 'right';

export function MecanimRiggingTab({ targetObj, armature, sceneObjects }: Props) {
  const setArmatureRigging = useStudio((s) => s.setArmatureRigging);

  const avatar = useMemo(() => ensureHumanoidAvatar(armature), [armature]);
  const rig: AnimationRiggingData = useMemo(
    () => armature.rigging ?? createDefaultAnimationRigging(armature),
    [armature],
  );

  const [handSide, setHandSide] = useState<HandSide>('right');

  const commit = (next: AnimationRiggingData, coalesce = true) => {
    setArmatureRigging(targetObj.id, next, coalesce);
  };

  const boneOptions = useMemo(
    () => [
      { value: '', label: '— Nenhum —' },
      ...armature.bones.map((b) => ({ value: b.id, label: b.name })),
    ],
    [armature.bones],
  );

  const objectTargetOptions = useMemo(
    () => [
      { value: '', label: 'Posição Manual (XYZ)' },
      ...sceneObjects
        .filter((o) => o.id !== targetObj.id && o.kind !== 'armature')
        .map((o) => ({ value: o.id, label: o.name })),
    ],
    [sceneObjects, targetObj.id],
  );

  const activeHand: HandFingerPoseData = rig.fingerRig[handSide];
  const updateHand = (patch: Partial<HandFingerPoseData>) => {
    commit({
      ...rig,
      enabled: true,
      fingerRig: {
        ...rig.fingerRig,
        [handSide]: { ...activeHand, ...patch },
      },
    });
  };

  const applyFingerPreset = (preset: 'open' | 'relax' | 'fist' | 'point' | 'grip') => {
    const map: Record<typeof preset, Partial<HandFingerPoseData>> = {
      open: { enabled: true, thumbCurl: -0.1, indexCurl: 0, middleCurl: 0, ringCurl: 0, pinkyCurl: 0, spread: 0.4 },
      relax: { enabled: true, thumbCurl: 0.25, indexCurl: 0.25, middleCurl: 0.3, ringCurl: 0.35, pinkyCurl: 0.4, spread: 0.05 },
      fist: { enabled: true, thumbCurl: 0.85, indexCurl: 1.25, middleCurl: 1.3, ringCurl: 1.3, pinkyCurl: 1.3, spread: -0.05 },
      point: { enabled: true, thumbCurl: 0.7, indexCurl: 0.05, middleCurl: 1.25, ringCurl: 1.25, pinkyCurl: 1.25, spread: 0 },
      grip: { enabled: true, thumbCurl: 0.55, indexCurl: 0.85, middleCurl: 0.9, ringCurl: 0.95, pinkyCurl: 0.95, spread: 0.02 },
    };
    updateHand(map[preset]);
  };

  const addTwoBoneChain = () => {
    const chain: TwoBoneIKConstraintData = {
      id: uid('ik_'),
      name: `Cadeia IK ${rig.twoBoneIK.length + 1}`,
      enabled: true,
      limbPreset: 'custom',
      rootBoneId: avatar.boneMap.rightUpperArm ?? null,
      midBoneId: avatar.boneMap.rightLowerArm ?? null,
      tipBoneId: avatar.boneMap.rightHand ?? null,
      targetObjectId: null,
      targetPos: [0.35, 1.15, 0.35],
      targetRot: [0, 0, 0],
      matchTargetRotation: false,
      hintObjectId: null,
      hintPos: [0.3, 1.0, -0.35],
      weight: 1,
      hintWeight: 0.75,
      maintainLength: true,
    };
    commit({ ...rig, enabled: true, twoBoneIK: [...rig.twoBoneIK, chain] }, false);
  };

  const rebuildDefaultIK = () => {
    const list: TwoBoneIKConstraintData[] = [];
    for (const preset of ['leftArm', 'rightArm', 'leftLeg', 'rightLeg'] as const) {
      const item = createDefaultTwoBoneIKFromAvatar(avatar, armature.bones, preset);
      if (item) list.push(item);
    }
    commit({ ...rig, enabled: true, twoBoneIK: list }, false);
  };

  const addAimConstraint = () => {
    const aim: AimConstraintData = {
      id: uid('aim_'),
      name: `Aim ${rig.aimConstraints.length + 1}`,
      enabled: true,
      boneId: avatar.boneMap.head ?? armature.bones[0]?.id ?? null,
      targetObjectId: null,
      targetPos: [0, 1.5, 3],
      aimAxis: [0, 0, 1],
      upAxis: [0, 1, 0],
      weight: 1,
      maxAngleDeg: 75,
    };
    commit({ ...rig, enabled: true, aimConstraints: [...rig.aimConstraints, aim] }, false);
  };

  const renderVec3Inputs = (val: Vec3, step: number, onChange: (next: Vec3) => void) => (
    <div className="mecanim-vec3">
      {(['X', 'Y', 'Z'] as const).map((lbl, idx) => (
        <label key={lbl} className="mecanim-vec3-cell">
          <span>{lbl}</span>
          <input
            type="number"
            className="num"
            step={step}
            value={Number((val[idx] ?? 0).toFixed(2))}
            onChange={(e) => {
              const next: Vec3 = [...val] as Vec3;
              next[idx] = Number(e.target.value) || 0;
              onChange(next);
            }}
          />
        </label>
      ))}
    </div>
  );

  return (
    <div className="mecanim-workspace">
      {/* Top master controls */}
      <div className="mecanim-toolbar-strip">
        <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={rig.enabled}
            onChange={(e) => commit({ ...rig, enabled: e.target.checked }, false)}
          />
          <strong>Animation Rigging &amp; IK em Tempo Real</strong>
        </label>
        <div className="row" style={{ gap: 6, marginLeft: 'auto' }}>
          <button type="button" className="btn small" onClick={rebuildDefaultIK}>
            Gerar Cadeias Mãos/Pés
          </button>
          <button type="button" className="btn small primary" onClick={addTwoBoneChain}>
            <PrismIcons.Plus size={11} /> + Two-Bone IK
          </button>
          <button type="button" className="btn small" onClick={addAimConstraint}>
            <PrismIcons.Plus size={11} /> + Aim
          </button>
        </div>
      </div>

      <div className="mecanim-grid-3">
        {/* Column 1: Root Motion + Foot Grounding + LookAt */}
        <div className="mecanim-col">
          {/* Root Motion */}
          <div className="mecanim-card">
            <div className="mecanim-card-head">
              <strong>Root Motion</strong>
              <input
                type="checkbox"
                checked={rig.rootMotion.enabled}
                onChange={(e) =>
                  commit({ ...rig, rootMotion: { ...rig.rootMotion, enabled: e.target.checked } }, false)
                }
              />
            </div>
            <div className="mecanim-check-grid">
              <label>
                <input
                  type="checkbox"
                  checked={rig.rootMotion.applyPositionXZ}
                  onChange={(e) => commit({ ...rig, rootMotion: { ...rig.rootMotion, applyPositionXZ: e.target.checked } }, false)}
                />
                <span>Mover XZ</span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={rig.rootMotion.applyPositionY}
                  onChange={(e) => commit({ ...rig, rootMotion: { ...rig.rootMotion, applyPositionY: e.target.checked } }, false)}
                />
                <span>Mover Y</span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={rig.rootMotion.applyRotationY}
                  onChange={(e) => commit({ ...rig, rootMotion: { ...rig.rootMotion, applyRotationY: e.target.checked } }, false)}
                />
                <span>Girar Yaw</span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={rig.rootMotion.bakeIntoPose}
                  onChange={(e) => commit({ ...rig, rootMotion: { ...rig.rootMotion, bakeIntoPose: e.target.checked } }, false)}
                />
                <span>Bake no Osso</span>
              </label>
            </div>
          </div>

          {/* Foot Grounding */}
          <div className="mecanim-card">
            <div className="mecanim-card-head">
              <strong>Foot Grounding IK</strong>
              <input
                type="checkbox"
                checked={rig.footGrounding.enabled}
                onChange={(e) =>
                  commit({ ...rig, enabled: true, footGrounding: { ...rig.footGrounding, enabled: e.target.checked } }, false)
                }
              />
            </div>
            <div className="mecanim-slider-row">
              <span>Peso</span>
              <input type="range" min={0} max={1} step={0.05} value={rig.footGrounding.weight}
                onChange={(e) => commit({ ...rig, enabled: true, footGrounding: { ...rig.footGrounding, weight: Number(e.target.value) } })} />
              <span className="mono">{rig.footGrounding.weight.toFixed(2)}</span>
            </div>
            <div className="mecanim-slider-row">
              <span>Altura Pélvis</span>
              <input type="range" min={0} max={1} step={0.05} value={rig.footGrounding.pelvisDropWeight}
                onChange={(e) => commit({ ...rig, enabled: true, footGrounding: { ...rig.footGrounding, pelvisDropWeight: Number(e.target.value) } })} />
              <span className="mono">{rig.footGrounding.pelvisDropWeight.toFixed(2)}</span>
            </div>
            <div className="mecanim-slider-row">
              <span>Offset Pé</span>
              <input type="range" min={-0.1} max={0.25} step={0.005} value={rig.footGrounding.footOffset}
                onChange={(e) => commit({ ...rig, enabled: true, footGrounding: { ...rig.footGrounding, footOffset: Number(e.target.value) } })} />
              <span className="mono">{rig.footGrounding.footOffset.toFixed(3)}</span>
            </div>
          </div>

          {/* LookAt IK */}
          <div className="mecanim-card">
            <div className="mecanim-card-head">
              <strong>LookAt IK (Cabeça &amp; Torso)</strong>
              <input
                type="checkbox"
                checked={rig.lookAt.enabled}
                onChange={(e) =>
                  commit({ ...rig, enabled: true, lookAt: { ...rig.lookAt, enabled: e.target.checked } }, false)
                }
              />
            </div>
            <SelectField
              size="sm"
              value={rig.lookAt.targetObjectId ?? ''}
              options={objectTargetOptions}
              onChange={(v) => commit({ ...rig, enabled: true, lookAt: { ...rig.lookAt, targetObjectId: v || null } }, false)}
            />
            {!rig.lookAt.targetObjectId && renderVec3Inputs(rig.lookAt.targetPos, 0.1, (pos) =>
              commit({ ...rig, enabled: true, lookAt: { ...rig.lookAt, targetPos: pos } })
            )}
            <div className="mecanim-slider-row">
              <span>Peso Global</span>
              <input type="range" min={0} max={1} step={0.05} value={rig.lookAt.weight}
                onChange={(e) => commit({ ...rig, enabled: true, lookAt: { ...rig.lookAt, weight: Number(e.target.value) } })} />
              <span className="mono">{rig.lookAt.weight.toFixed(2)}</span>
            </div>
            <div className="mecanim-slider-row">
              <span>Cabeça</span>
              <input type="range" min={0} max={1} step={0.05} value={rig.lookAt.headWeight}
                onChange={(e) => commit({ ...rig, enabled: true, lookAt: { ...rig.lookAt, headWeight: Number(e.target.value) } })} />
              <span className="mono">{rig.lookAt.headWeight.toFixed(2)}</span>
            </div>
            <div className="mecanim-slider-row">
              <span>Torso</span>
              <input type="range" min={0} max={1} step={0.05} value={rig.lookAt.bodyWeight}
                onChange={(e) => commit({ ...rig, enabled: true, lookAt: { ...rig.lookAt, bodyWeight: Number(e.target.value) } })} />
              <span className="mono">{rig.lookAt.bodyWeight.toFixed(2)}</span>
            </div>
          </div>
        </div>

        {/* Column 2: Body Controls + Finger Rigging */}
        <div className="mecanim-col">
          {/* Manual Body Controls */}
          <div className="mecanim-card">
            <div className="mecanim-card-head">
              <strong>Controle Manual do Corpo</strong>
              <input
                type="checkbox"
                checked={rig.bodyControls.enabled}
                onChange={(e) =>
                  commit({ ...rig, enabled: true, bodyControls: { ...rig.bodyControls, enabled: e.target.checked } }, false)
                }
              />
            </div>
            <div className="mecanim-field">
              <span>Deslocamento da Pelve (m)</span>
              {renderVec3Inputs(rig.bodyControls.pelvisOffset, 0.02, (v) =>
                commit({ ...rig, enabled: true, bodyControls: { ...rig.bodyControls, enabled: true, pelvisOffset: v } })
              )}
            </div>
            <div className="mecanim-field">
              <span>Coluna / Spine (rad)</span>
              {renderVec3Inputs(rig.bodyControls.spineBend, 0.05, (v) =>
                commit({ ...rig, enabled: true, bodyControls: { ...rig.bodyControls, enabled: true, spineBend: v } })
              )}
            </div>
            <div className="mecanim-field">
              <span>Peito / Chest (rad)</span>
              {renderVec3Inputs(rig.bodyControls.chestBend, 0.05, (v) =>
                commit({ ...rig, enabled: true, bodyControls: { ...rig.bodyControls, enabled: true, chestBend: v } })
              )}
            </div>
            <div className="mecanim-field">
              <span>Cabeça / Head (rad)</span>
              {renderVec3Inputs(rig.bodyControls.headBend, 0.05, (v) =>
                commit({ ...rig, enabled: true, bodyControls: { ...rig.bodyControls, enabled: true, headBend: v } })
              )}
            </div>
          </div>

          {/* Per-hand Finger Rigging */}
          <div className="mecanim-card">
            <div className="mecanim-card-head">
              <strong>Mãos &amp; Dedos ({handSide === 'left' ? 'Esq.' : 'Dir.'})</strong>
              <div className="row" style={{ gap: 4 }}>
                <button
                  type="button"
                  className={`mecanim-pill${handSide === 'left' ? ' active' : ''}`}
                  onClick={() => setHandSide('left')}
                >Esq.</button>
                <button
                  type="button"
                  className={`mecanim-pill${handSide === 'right' ? ' active' : ''}`}
                  onClick={() => setHandSide('right')}
                >Dir.</button>
                <input
                  type="checkbox"
                  checked={activeHand.enabled}
                  onChange={(e) => updateHand({ enabled: e.target.checked })}
                />
              </div>
            </div>

            <div className="mecanim-pill-bar">
              <button type="button" className="btn tiny" onClick={() => applyFingerPreset('open')}>Aberta</button>
              <button type="button" className="btn tiny" onClick={() => applyFingerPreset('relax')}>Relaxada</button>
              <button type="button" className="btn tiny" onClick={() => applyFingerPreset('fist')}>Punho</button>
              <button type="button" className="btn tiny" onClick={() => applyFingerPreset('point')}>Apontar</button>
              <button type="button" className="btn tiny" onClick={() => applyFingerPreset('grip')}>Segurar</button>
            </div>

            {([
              ['thumbCurl', 'Polegar', -0.4, 1.4],
              ['indexCurl', 'Indicador', -0.4, 1.4],
              ['middleCurl', 'Médio', -0.4, 1.4],
              ['ringCurl', 'Anelar', -0.4, 1.4],
              ['pinkyCurl', 'Mínimo', -0.4, 1.4],
              ['spread', 'Abertura', -0.8, 0.8],
            ] as const).map(([key, label, min, max]) => (
              <div key={key} className="mecanim-slider-row">
                <span>{label}</span>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={0.05}
                  value={activeHand[key]}
                  onChange={(e) => updateHand({ enabled: true, [key]: Number(e.target.value) })}
                />
                <span className="mono">{activeHand[key].toFixed(2)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Column 3: Two-Bone IK Chains & Custom Aim Constraints */}
        <div className="mecanim-col">
          {rig.twoBoneIK.map((ik, idx) => {
            const updateIk = (patch: Partial<TwoBoneIKConstraintData>, coalesce = true) => {
              const nextList = rig.twoBoneIK.map((item, i) => (i === idx ? { ...item, ...patch } : item));
              commit({ ...rig, enabled: true, twoBoneIK: nextList }, coalesce);
            };
            return (
              <div key={ik.id} className="mecanim-card">
                <div className="mecanim-card-head">
                  <div className="row" style={{ gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={ik.enabled}
                      onChange={(e) => updateIk({ enabled: e.target.checked }, false)}
                    />
                    <input
                      className="input"
                      style={{ height: 22, fontSize: 11.5, fontWeight: 600 }}
                      value={ik.name}
                      onChange={(e) => updateIk({ name: e.target.value })}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn tiny icon"
                    title="Remover cadeia IK"
                    onClick={() => commit({ ...rig, twoBoneIK: rig.twoBoneIK.filter((_, i) => i !== idx) }, false)}
                  >
                    <PrismIcons.Trash size={11} />
                  </button>
                </div>

                <div className="mecanim-slider-row">
                  <span>Peso IK</span>
                  <input type="range" min={0} max={1} step={0.05} value={ik.weight}
                    onChange={(e) => updateIk({ enabled: true, weight: Number(e.target.value) })} />
                  <span className="mono">{ik.weight.toFixed(2)}</span>
                </div>

                <div className="mecanim-bone-triple">
                  <SelectField size="sm" value={ik.rootBoneId ?? ''} options={boneOptions} onChange={(v) => updateIk({ rootBoneId: v || null }, false)} />
                  <SelectField size="sm" value={ik.midBoneId ?? ''} options={boneOptions} onChange={(v) => updateIk({ midBoneId: v || null }, false)} />
                  <SelectField size="sm" value={ik.tipBoneId ?? ''} options={boneOptions} onChange={(v) => updateIk({ tipBoneId: v || null }, false)} />
                </div>

                <div className="mecanim-field">
                  <span>Alvo (Target)</span>
                  <SelectField size="sm" value={ik.targetObjectId ?? ''} options={objectTargetOptions} onChange={(v) => updateIk({ targetObjectId: v || null }, false)} />
                  {!ik.targetObjectId && renderVec3Inputs(ik.targetPos, 0.05, (pos) => updateIk({ enabled: true, targetPos: pos }))}
                </div>

                <div className="mecanim-field">
                  <span>Pole / Cotovelo-Joelho (Hint)</span>
                  <SelectField size="sm" value={ik.hintObjectId ?? ''} options={objectTargetOptions} onChange={(v) => updateIk({ hintObjectId: v || null }, false)} />
                  {!ik.hintObjectId && renderVec3Inputs(ik.hintPos, 0.05, (pos) => updateIk({ hintPos: pos }))}
                </div>
              </div>
            );
          })}

          {rig.aimConstraints.map((aim, idx) => {
            const updateAim = (patch: Partial<AimConstraintData>, coalesce = true) => {
              const nextList = rig.aimConstraints.map((item, i) => (i === idx ? { ...item, ...patch } : item));
              commit({ ...rig, enabled: true, aimConstraints: nextList }, coalesce);
            };
            return (
              <div key={aim.id} className="mecanim-card">
                <div className="mecanim-card-head">
                  <div className="row" style={{ gap: 6 }}>
                    <input type="checkbox" checked={aim.enabled} onChange={(e) => updateAim({ enabled: e.target.checked }, false)} />
                    <input className="input" style={{ height: 22, fontSize: 11.5 }} value={aim.name} onChange={(e) => updateAim({ name: e.target.value })} />
                  </div>
                  <button type="button" className="btn tiny icon" onClick={() => commit({ ...rig, aimConstraints: rig.aimConstraints.filter((_, i) => i !== idx) }, false)}>
                    <PrismIcons.Trash size={11} />
                  </button>
                </div>
                <SelectField size="sm" value={aim.boneId ?? ''} options={boneOptions} onChange={(v) => updateAim({ boneId: v || null }, false)} />
                <SelectField size="sm" value={aim.targetObjectId ?? ''} options={objectTargetOptions} onChange={(v) => updateAim({ targetObjectId: v || null }, false)} />
                {!aim.targetObjectId && renderVec3Inputs(aim.targetPos, 0.1, (pos) => updateAim({ targetPos: pos }))}
                <div className="mecanim-slider-row">
                  <span>Peso</span>
                  <input type="range" min={0} max={1} step={0.05} value={aim.weight}
                    onChange={(e) => updateAim({ weight: Number(e.target.value) })} />
                  <span className="mono">{aim.weight.toFixed(2)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
