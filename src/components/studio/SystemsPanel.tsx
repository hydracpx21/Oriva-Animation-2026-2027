import { useEffect, useMemo, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { uid } from '../../lib/utils';
import {
  engineSystems,
  type QualityTier,
  type SystemCapabilityMeta,
} from '../../engine/systems/SystemRegistry';
import { createDefaultWaterVolume } from '../../engine/render/WaterSystem';
import { createDefaultVegetationLayer } from '../../engine/render/VegetationSystem';
import { DEFAULT_WORLD_STREAMING_CONFIG, worldStreamingSystem } from '../../engine/world/WorldStreamingSystem';
import { DEFAULT_GI_CONFIG } from '../../engine/render/GlobalIlluminationSystem';
import { multiplayerSystem } from '../../engine/network/MultiplayerSystem';
import { spatialAudioSystem, type ReverbPreset } from '../../engine/audio/SpatialAudioSystem';
import { destructionSystem } from '../../engine/physics/DestructionSystem';
import { btRegistry } from '../../engine/ai/AIBehaviors';
import { ProfilerPanel } from './ProfilerPanel';
import type {
  DestructibleConfig,
  GIQualityMode,
  ProceduralRigConfig,
  SpatialAudioEmitterConfig,
  VegetationSpeciesKind,
} from '../../types';

type SysTabId =
  | 'ai'
  | 'multiplayer'
  | 'water'
  | 'proceduralAnim'
  | 'destruction'
  | 'vegetation'
  | 'spatialAudio'
  | 'worldStreaming'
  | 'globalIllumination'
  | 'profiler';

const SYS_TABS: ReadonlyArray<{ id: SysTabId; label: string; icon: typeof PrismIcons.Cpu }> = [
  { id: 'ai', label: 'IA de NPCs', icon: PrismIcons.PersonRig },
  { id: 'multiplayer', label: 'Multiplayer', icon: PrismIcons.Globe },
  { id: 'water', label: 'Água 3D', icon: PrismIcons.Droplet },
  { id: 'proceduralAnim', label: 'Anim. Procedural', icon: PrismIcons.Move },
  { id: 'destruction', label: 'Destruição', icon: PrismIcons.Flame },
  { id: 'vegetation', label: 'Vegetação', icon: PrismIcons.Terrain },
  { id: 'spatialAudio', label: 'Áudio Espacial', icon: PrismIcons.Headphones },
  { id: 'worldStreaming', label: 'Streaming', icon: PrismIcons.Boxes3 },
  { id: 'globalIllumination', label: 'Ilum. Global', icon: PrismIcons.Sun },
  { id: 'profiler', label: 'Profiling', icon: PrismIcons.Cpu },
];

const QUALITY_OPTIONS: ReadonlyArray<{ id: QualityTier; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'android-low', label: 'Android Low' },
  { id: 'android-mid', label: 'Android Mid' },
  { id: 'pc-balanced', label: 'PC Balanced' },
  { id: 'pc-ultra', label: 'PC Ultra' },
];

function emitSystemAction(type: string, payload?: Record<string, unknown>) {
  window.dispatchEvent(new CustomEvent('prism:system-action', { detail: { type, payload } }));
}

export function SystemsPanel() {
  const project = useStudio((s) => s.project);
  const mutate = useStudio((s) => s.mutate);
  const [activeTab, setActiveTab] = useState<SysTabId>('ai');
  const [qualityTier, setQualityTier] = useState<QualityTier>(() => engineSystems.getQualityTier());
  const [effectiveTier, setEffectiveTier] = useState<string>(() => engineSystems.getEffectiveQualityTier());
  const [registrySnap, setRegistrySnap] = useState<
    Array<{ meta: SystemCapabilityMeta; enabled: boolean; metrics: Record<string, number | string | boolean> }>
  >(() => engineSystems.snapshotMetrics());
  const [mpStatus, setMpStatus] = useState('');
  const [roomName, setRoomName] = useState('Arena PRISM');
  const [roomCode, setRoomCode] = useState('');
  const [playerName, setPlayerName] = useState('Jogador');
  const [audioPreview, setAudioPreview] = useState(false);
  const [reverbPreset, setReverbPreset] = useState<ReverbPreset>(() => spatialAudioSystem.getReverbPreset());
  const [blastRadius, setBlastRadius] = useState(10);
  const [blastForce, setBlastForce] = useState(11);

  useEffect(() => {
    const refresh = () => {
      setQualityTier(engineSystems.getQualityTier());
      setEffectiveTier(engineSystems.getEffectiveQualityTier());
      setRegistrySnap(engineSystems.snapshotMetrics());
    };
    const unsub = engineSystems.subscribe(refresh);
    const id = window.setInterval(refresh, 800);
    return () => {
      unsub();
      window.clearInterval(id);
    };
  }, []);

  const currentMod = useMemo(
    () => registrySnap.find((r) => r.meta.id === activeTab),
    [registrySnap, activeTab],
  );

  if (!project) {
    return <div className="systems-empty">Abra um projeto para configurar os sistemas da engine.</div>;
  }

  const handleQualityChange = (tier: QualityTier) => {
    setQualityTier(tier);
    emitSystemAction('setQualityTier', { tier });
    engineSystems.setQualityTier(tier);
    setEffectiveTier(engineSystems.getEffectiveQualityTier());
  };

  const toggleModule = (id: SysTabId, enabled: boolean) => {
    engineSystems.setEnabled(id, enabled);
    setRegistrySnap(engineSystems.snapshotMetrics());
  };

  const sceneObjects = project.objects;
  const waterVolumes = project.waterVolumes ?? [];
  const vegLayers = project.vegetationLayers ?? [];
  const destructibles = project.destructibles ?? [];
  const spatialEmitters = project.spatialEmitters ?? [];
  const procRigs = project.proceduralRigs ?? [];
  const streamingCfg = project.worldStreaming ?? DEFAULT_WORLD_STREAMING_CONFIG;
  const giCfg = project.globalIllumination ?? DEFAULT_GI_CONFIG;
  const aiAgents = sceneObjects.filter((o) => o.aiAgent?.enabled);
  const mpMetrics = multiplayerSystem.getMetrics();
  const chunks = worldStreamingSystem.getChunkList();
  const destStates = destructionSystem.getStates();
  const btIds = btRegistry.list();

  return (
    <div className="systems-root">
      <div className="systems-sidebar">
        <div className="systems-tier-box">
          <label className="systems-label">Qualidade ({effectiveTier})</label>
          <select
            className="systems-select"
            value={qualityTier}
            onChange={(e) => handleQualityChange(e.target.value as QualityTier)}
          >
            {QUALITY_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>{opt.label}</option>
            ))}
          </select>
        </div>

        <div className="systems-nav">
          {SYS_TABS.map((item) => {
            const Icon = item.icon;
            const mod = registrySnap.find((r) => r.meta.id === item.id);
            return (
              <button
                key={item.id}
                type="button"
                className={`systems-nav-btn${activeTab === item.id ? ' active' : ''}${mod && !mod.enabled ? ' off' : ''}`}
                onClick={() => setActiveTab(item.id)}
              >
                <Icon size={12} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="systems-content">
        {activeTab !== 'profiler' && (
          <div className="systems-head">
            <div className="systems-head-title">
              <strong>{SYS_TABS.find((t) => t.id === activeTab)?.label}</strong>
              {currentMod && (
                <span className="systems-head-desc">{currentMod.meta.description}</span>
              )}
            </div>
            {currentMod && (
              <label className="systems-toggle">
                <input
                  type="checkbox"
                  checked={currentMod.enabled}
                  onChange={(e) => toggleModule(activeTab, e.target.checked)}
                />
                <span>{currentMod.enabled ? 'Ativo' : 'Desativado'}</span>
              </label>
            )}
          </div>
        )}

        {/* 1. IA DE NPCs */}
        {activeTab === 'ai' && (
          <div className="systems-section">
            <div className="systems-actions-row">
              <button
                type="button"
                className="systems-btn primary"
                onClick={() => emitSystemAction('emitAiNoise', { pos: [0, 0, 0], radius: 18, loudness: 1 })}
              >
                Emitir Ruído (0,0,0)
              </button>
              <span className="systems-stat-inline">NPCs ativos: <b>{aiAgents.length}</b></span>
              <span className="systems-stat-inline">Árvores BT: <b>{btIds.length}</b></span>
            </div>
            <div className="systems-kv-grid">
              {Object.entries(currentMod?.metrics ?? {}).map(([k, v]) => (
                <div key={k} className="systems-kv"><span>{k}</span><b>{String(v)}</b></div>
              ))}
            </div>
            <div className="systems-list">
              {aiAgents.length === 0 ? (
                <div className="systems-hint">Ative o componente AI Agent em qualquer objeto no Inspetor para controlá-lo aqui.</div>
              ) : (
                aiAgents.map((obj) => (
                  <div key={obj.id} className="systems-item-row">
                    <span className="systems-item-name">{obj.name}</span>
                    <span className="systems-mono">vel {obj.aiAgent?.speed ?? 3} m/s · raio {obj.aiAgent?.detectionRadius ?? 10}m</span>
                    <select
                      className="systems-select-sm"
                      value={obj.aiAgent?.state ?? 'idle'}
                      onChange={(e) =>
                        mutate('Alterar estado IA', (p) => {
                          const target = p.objects.find((o) => o.id === obj.id);
                          if (target?.aiAgent) target.aiAgent.state = e.target.value as 'idle' | 'patrol' | 'chase' | 'flee';
                        })
                      }
                    >
                      <option value="idle">Idle</option>
                      <option value="patrol">Patrol</option>
                      <option value="chase">Chase</option>
                      <option value="flee">Flee</option>
                    </select>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* 2. MULTIPLAYER */}
        {activeTab === 'multiplayer' && (
          <div className="systems-section">
            <div className="systems-form-row">
              <input className="systems-input" value={playerName} onChange={(e) => setPlayerName(e.target.value)} placeholder="Nome do jogador" />
              <input className="systems-input" value={roomName} onChange={(e) => setRoomName(e.target.value)} placeholder="Nome da sala" />
              <button
                type="button"
                className="systems-btn primary"
                onClick={async () => {
                  try {
                    const snap = await multiplayerSystem.createAndJoinRoom({ name: roomName || 'Sala PRISM', playerName: playerName || 'Jogador' });
                    setRoomCode(snap.code);
                    setMpStatus(`Sala criada: ${snap.code}`);
                  } catch (err) {
                    setMpStatus(String((err as Error)?.message ?? err));
                  }
                }}
              >
                Criar Sala
              </button>
            </div>
            <div className="systems-form-row">
              <input className="systems-input" value={roomCode} onChange={(e) => setRoomCode(e.target.value.toUpperCase())} placeholder="Código da sala" />
              <button
                type="button"
                className="systems-btn"
                onClick={async () => {
                  try {
                    const snap = await multiplayerSystem.joinRoom(roomCode, { playerName: playerName || 'Jogador' });
                    setMpStatus(`Conectado: ${snap.code}`);
                  } catch (err) {
                    setMpStatus(String((err as Error)?.message ?? err));
                  }
                }}
              >
                Entrar
              </button>
              <button
                type="button"
                className="systems-btn"
                onClick={() => {
                  multiplayerSystem.leave();
                  setMpStatus('Desconectado');
                }}
              >
                Sair
              </button>
              <button
                type="button"
                className="systems-btn"
                onClick={async () => {
                  const ok = await multiplayerSystem.sendRpc('ping', { t: Date.now() });
                  setMpStatus(ok ? 'RPC ping enviado' : 'Sem conexão ativa');
                }}
              >
                Testar RPC
              </button>
            </div>
            {mpStatus && <div className="systems-hint">{mpStatus}</div>}
            <div className="systems-kv-grid">
              <div className="systems-kv"><span>Conectado</span><b>{mpMetrics.connected ? 'Sim' : 'Não'}</b></div>
              <div className="systems-kv"><span>Sala</span><b>{mpMetrics.roomCode || '—'}</b></div>
              <div className="systems-kv"><span>Jogadores</span><b>{mpMetrics.playerCount}</b></div>
              <div className="systems-kv"><span>RTT</span><b>{mpMetrics.rttMs} ms</b></div>
              <div className="systems-kv"><span>Tick Rate</span><b>{mpMetrics.txRateHz} Hz</b></div>
              <div className="systems-kv"><span>Entidades Sync</span><b>{mpMetrics.replicatedEntities}</b></div>
            </div>
          </div>
        )}

        {/* 3. ÁGUA 3D */}
        {activeTab === 'water' && (
          <div className="systems-section">
            <div className="systems-actions-row">
              <button
                type="button"
                className="systems-btn primary"
                onClick={() =>
                  mutate('Adicionar Água 3D', (p) => {
                    const list = p.waterVolumes ? [...p.waterVolumes] : [];
                    list.push(createDefaultWaterVolume(uid('wtr_'), `Água ${list.length + 1}`));
                    p.waterVolumes = list;
                  })
                }
              >
                <PrismIcons.Plus size={11} /> Novo Volume de Água
              </button>
            </div>
            <div className="systems-list">
              {waterVolumes.length === 0 ? (
                <div className="systems-hint">Nenhum volume de água criado. Clique em Novo Volume de Água para adicionar shader Gerstner 3D com espuma e cáusticas.</div>
              ) : (
                waterVolumes.map((vol) => (
                  <div key={vol.id} className="systems-card">
                    <div className="systems-card-head">
                      <label className="systems-toggle">
                        <input
                          type="checkbox"
                          checked={vol.enabled}
                          onChange={(e) =>
                            mutate('Água ativa', (p) => {
                              const t = p.waterVolumes?.find((w) => w.id === vol.id);
                              if (t) t.enabled = e.target.checked;
                            })
                          }
                        />
                        <strong>{vol.name}</strong>
                      </label>
                      <button
                        type="button"
                        className="systems-icon-btn"
                        title="Remover"
                        onClick={() =>
                          mutate('Remover água', (p) => {
                            p.waterVolumes = (p.waterVolumes ?? []).filter((w) => w.id !== vol.id);
                          })
                        }
                      >
                        <PrismIcons.Trash size={11} />
                      </button>
                    </div>
                    <div className="systems-controls-grid">
                      <label>Largura <input type="number" className="systems-num" value={vol.width} onChange={(e) => mutate('Largura água', (p) => { const t = p.waterVolumes?.find((w) => w.id === vol.id); if (t) t.width = Math.max(4, Number(e.target.value) || 4); })} /></label>
                      <label>Profund. <input type="number" className="systems-num" value={vol.depth} onChange={(e) => mutate('Profundidade água', (p) => { const t = p.waterVolumes?.find((w) => w.id === vol.id); if (t) t.depth = Math.max(4, Number(e.target.value) || 4); })} /></label>
                      <label>Altura Y <input type="number" step="0.2" className="systems-num" value={vol.center[1]} onChange={(e) => mutate('Altura água', (p) => { const t = p.waterVolumes?.find((w) => w.id === vol.id); if (t) t.center = [t.center[0], Number(e.target.value) || 0, t.center[2]]; })} /></label>
                      <label>Opacidade <input type="range" min={0.15} max={1} step={0.05} value={vol.opacity} onChange={(e) => mutate('Opacidade água', (p) => { const t = p.waterVolumes?.find((w) => w.id === vol.id); if (t) t.opacity = Number(e.target.value); })} /></label>
                      <label>Cáusticas <input type="range" min={0} max={2} step={0.05} value={vol.causticsIntensity} onChange={(e) => mutate('Cáusticas água', (p) => { const t = p.waterVolumes?.find((w) => w.id === vol.id); if (t) t.causticsIntensity = Number(e.target.value); })} /></label>
                      <label>Rasa <input type="color" value={vol.shallowColor} onChange={(e) => mutate('Cor rasa', (p) => { const t = p.waterVolumes?.find((w) => w.id === vol.id); if (t) t.shallowColor = e.target.value; })} /></label>
                      <label>Funda <input type="color" value={vol.deepColor} onChange={(e) => mutate('Cor funda', (p) => { const t = p.waterVolumes?.find((w) => w.id === vol.id); if (t) t.deepColor = e.target.value; })} /></label>
                      <label>Espuma <input type="color" value={vol.foamColor} onChange={(e) => mutate('Cor espuma', (p) => { const t = p.waterVolumes?.find((w) => w.id === vol.id); if (t) t.foamColor = e.target.value; })} /></label>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* 4. ANIMAÇÃO PROCEDURAL */}
        {activeTab === 'proceduralAnim' && (
          <div className="systems-section">
            <div className="systems-actions-row">
              <button
                type="button"
                className="systems-btn primary"
                disabled={sceneObjects.length === 0}
                onClick={() =>
                  mutate('Novo rig procedural', (p) => {
                    const obj = p.objects[0];
                    if (!obj) return;
                    const rig: ProceduralRigConfig = {
                      id: uid('rig_'),
                      objectId: obj.id,
                      name: `Rig ${(p.proceduralRigs?.length ?? 0) + 1}`,
                      enabled: true,
                      mode: 'gait',
                      targetObjectId: null,
                      targetPos: [0, 1.5, 4],
                      stiffness: 18,
                      damping: 3.5,
                      amplitude: 0.25,
                      frequency: 1.5,
                      maxAngleDeg: 35,
                      weight: 1,
                    };
                    p.proceduralRigs = [...(p.proceduralRigs ?? []), rig];
                  })
                }
              >
                <PrismIcons.Plus size={11} /> Adicionar Rig IK/Spring/Gait
              </button>
            </div>
            <div className="systems-list">
              {procRigs.length === 0 ? (
                <div className="systems-hint">Nenhum rig procedural ativo. Adicione Two-Bone IK, FABRIK, Look-At, Spring ou Gait a qualquer objeto.</div>
              ) : (
                procRigs.map((rig) => (
                  <div key={rig.id} className="systems-card">
                    <div className="systems-card-head">
                      <label className="systems-toggle">
                        <input
                          type="checkbox"
                          checked={rig.enabled}
                          onChange={(e) => mutate('Rig ativo', (p) => { const r = p.proceduralRigs?.find((x) => x.id === rig.id); if (r) r.enabled = e.target.checked; })}
                        />
                        <strong>{rig.name}</strong>
                      </label>
                      <button type="button" className="systems-icon-btn" onClick={() => mutate('Remover rig', (p) => { p.proceduralRigs = (p.proceduralRigs ?? []).filter((x) => x.id !== rig.id); })}>
                        <PrismIcons.Trash size={11} />
                      </button>
                    </div>
                    <div className="systems-controls-grid">
                      <label>Objeto
                        <select className="systems-select-sm" value={rig.objectId} onChange={(e) => mutate('Objeto rig', (p) => { const r = p.proceduralRigs?.find((x) => x.id === rig.id); if (r) r.objectId = e.target.value; })}>
                          {sceneObjects.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                        </select>
                      </label>
                      <label>Modo
                        <select className="systems-select-sm" value={rig.mode} onChange={(e) => mutate('Modo rig', (p) => { const r = p.proceduralRigs?.find((x) => x.id === rig.id); if (r) r.mode = e.target.value as ProceduralRigConfig['mode']; })}>
                          <option value="gait">Gait</option>
                          <option value="spring">Spring/Jiggle</option>
                          <option value="lookAt">Look-At</option>
                          <option value="ik-two-bone">Two-Bone IK</option>
                          <option value="fabrik">FABRIK</option>
                          <option value="footPlant">Foot Planting</option>
                        </select>
                      </label>
                      <label>Rigidez <input type="number" className="systems-num" value={rig.stiffness} onChange={(e) => mutate('Rigidez', (p) => { const r = p.proceduralRigs?.find((x) => x.id === rig.id); if (r) r.stiffness = Math.max(1, Number(e.target.value) || 1); })} /></label>
                      <label>Amort. <input type="number" step="0.2" className="systems-num" value={rig.damping} onChange={(e) => mutate('Amortecimento', (p) => { const r = p.proceduralRigs?.find((x) => x.id === rig.id); if (r) r.damping = Math.max(0.1, Number(e.target.value) || 0.1); })} /></label>
                      <label>Amp. <input type="number" step="0.05" className="systems-num" value={rig.amplitude} onChange={(e) => mutate('Amplitude', (p) => { const r = p.proceduralRigs?.find((x) => x.id === rig.id); if (r) r.amplitude = Number(e.target.value) || 0; })} /></label>
                      <label>Peso <input type="range" min={0} max={1} step={0.05} value={rig.weight} onChange={(e) => mutate('Peso rig', (p) => { const r = p.proceduralRigs?.find((x) => x.id === rig.id); if (r) r.weight = Number(e.target.value); })} /></label>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* 5. DESTRUIÇÃO FÍSICA */}
        {activeTab === 'destruction' && (
          <div className="systems-section">
            <div className="systems-actions-row">
              <button
                type="button"
                className="systems-btn primary"
                disabled={sceneObjects.length === 0}
                onClick={() =>
                  mutate('Adicionar Destruível', (p) => {
                    const obj = p.objects.find((o) => o.kind === 'mesh') ?? p.objects[0];
                    if (!obj) return;
                    const cfg: DestructibleConfig = {
                      id: uid('dst_'),
                      objectId: obj.id,
                      name: obj.name,
                      enabled: true,
                      health: 100,
                      stressThreshold: 10,
                      fragmentCount: 20,
                      fragmentScale: 1,
                      explosionForce: 8.5,
                      gravityScale: 1,
                      debrisLifetimeSec: 8,
                      chainRadius: 6,
                    };
                    p.destructibles = [...(p.destructibles ?? []), cfg];
                  })
                }
              >
                <PrismIcons.Plus size={11} /> Tornar Objeto Destruível
              </button>
              <button
                type="button"
                className="systems-btn danger"
                onClick={() => emitSystemAction('triggerExplosion', { origin: [0, 1, 0], radius: blastRadius, force: blastForce, damage: 150 })}
              >
                Explosão em Raio ({blastRadius}m)
              </button>
              <button type="button" className="systems-btn" onClick={() => emitSystemAction('repairDestructibles')}>
                Reparar Tudo
              </button>
              <label className="systems-inline-ctrl">Raio <input type="number" className="systems-num" value={blastRadius} onChange={(e) => setBlastRadius(Math.max(1, Number(e.target.value) || 1))} /></label>
              <label className="systems-inline-ctrl">Força <input type="number" className="systems-num" value={blastForce} onChange={(e) => setBlastForce(Math.max(1, Number(e.target.value) || 1))} /></label>
            </div>
            <div className="systems-list">
              {destructibles.length === 0 ? (
                <div className="systems-hint">Vincule objetos da cena para fratura 3D, estresse estrutural e explosões em cadeia.</div>
              ) : (
                destructibles.map((d) => {
                  const st = destStates.find((s) => s.id === d.id);
                  return (
                    <div key={d.id} className="systems-card">
                      <div className="systems-card-head">
                        <strong>{d.name}</strong>
                        <div className="systems-actions-row">
                          <span className="systems-mono">{st?.fractured ? 'FRATURADO' : `HP ${st?.health ?? d.health}/${d.health}`}</span>
                          <button type="button" className="systems-btn danger" onClick={() => emitSystemAction('fractureObject', { id: d.id })}>Detonar</button>
                          <button type="button" className="systems-icon-btn" onClick={() => mutate('Remover destruível', (p) => { p.destructibles = (p.destructibles ?? []).filter((x) => x.id !== d.id); })}>
                            <PrismIcons.Trash size={11} />
                          </button>
                        </div>
                      </div>
                      <div className="systems-controls-grid">
                        <label>Objeto
                          <select className="systems-select-sm" value={d.objectId} onChange={(e) => mutate('Objeto destruível', (p) => { const x = p.destructibles?.find((k) => k.id === d.id); const o = p.objects.find((ob) => ob.id === e.target.value); if (x) { x.objectId = e.target.value; if (o) x.name = o.name; } })}>
                            {sceneObjects.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                          </select>
                        </label>
                        <label>Fragmentos <input type="number" min={4} max={160} className="systems-num" value={d.fragmentCount} onChange={(e) => mutate('Fragmentos', (p) => { const x = p.destructibles?.find((k) => k.id === d.id); if (x) x.fragmentCount = Math.max(4, Number(e.target.value) || 4); })} /></label>
                        <label>Força <input type="number" step="0.5" className="systems-num" value={d.explosionForce} onChange={(e) => mutate('Força explosão', (p) => { const x = p.destructibles?.find((k) => k.id === d.id); if (x) x.explosionForce = Math.max(0.5, Number(e.target.value) || 0.5); })} /></label>
                        <label>Cadeia (m) <input type="number" step="0.5" className="systems-num" value={d.chainRadius} onChange={(e) => mutate('Raio cadeia', (p) => { const x = p.destructibles?.find((k) => k.id === d.id); if (x) x.chainRadius = Math.max(0, Number(e.target.value) || 0); })} /></label>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* 6. VEGETAÇÃO */}
        {activeTab === 'vegetation' && (
          <div className="systems-section">
            <div className="systems-actions-row">
              {(['grass', 'fern', 'shrub', 'conifer', 'broadleaf', 'rock'] as VegetationSpeciesKind[]).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  className="systems-btn"
                  onClick={() =>
                    mutate('Adicionar vegetação', (p) => {
                      const layer = createDefaultVegetationLayer(uid('veg_'), sp);
                      p.vegetationLayers = [...(p.vegetationLayers ?? []), layer];
                    })
                  }
                >
                  + {sp}
                </button>
              ))}
            </div>
            <div className="systems-list">
              {vegLayers.length === 0 ? (
                <div className="systems-hint">Adicione camadas de vegetação GPU-instanced (grama, samambaia, arbusto, pinheiro, árvore ou rochas).</div>
              ) : (
                vegLayers.map((layer) => (
                  <div key={layer.id} className="systems-card">
                    <div className="systems-card-head">
                      <label className="systems-toggle">
                        <input
                          type="checkbox"
                          checked={layer.enabled}
                          onChange={(e) => mutate('Vegetação ativa', (p) => { const l = p.vegetationLayers?.find((x) => x.id === layer.id); if (l) l.enabled = e.target.checked; })}
                        />
                        <strong>{layer.name} ({layer.species})</strong>
                      </label>
                      <button type="button" className="systems-icon-btn" onClick={() => mutate('Remover vegetação', (p) => { p.vegetationLayers = (p.vegetationLayers ?? []).filter((x) => x.id !== layer.id); })}>
                        <PrismIcons.Trash size={11} />
                      </button>
                    </div>
                    <div className="systems-controls-grid">
                      <label>Qtd <input type="number" min={10} max={20000} className="systems-num" value={layer.count} onChange={(e) => mutate('Qtd vegetação', (p) => { const l = p.vegetationLayers?.find((x) => x.id === layer.id); if (l) l.count = Math.max(1, Number(e.target.value) || 1); })} /></label>
                      <label>Área <input type="number" min={5} className="systems-num" value={layer.areaSize} onChange={(e) => mutate('Área vegetação', (p) => { const l = p.vegetationLayers?.find((x) => x.id === layer.id); if (l) l.areaSize = Math.max(5, Number(e.target.value) || 5); })} /></label>
                      <label>Vento <input type="range" min={0} max={2} step={0.05} value={layer.windStrength} onChange={(e) => mutate('Vento vegetação', (p) => { const l = p.vegetationLayers?.find((x) => x.id === layer.id); if (l) l.windStrength = Number(e.target.value); })} /></label>
                      <label>LOD (m) <input type="number" className="systems-num" value={layer.lodDistance} onChange={(e) => mutate('LOD vegetação', (p) => { const l = p.vegetationLayers?.find((x) => x.id === layer.id); if (l) l.lodDistance = Math.max(15, Number(e.target.value) || 15); })} /></label>
                      <label>Base <input type="color" value={layer.baseColor} onChange={(e) => mutate('Cor base vegetação', (p) => { const l = p.vegetationLayers?.find((x) => x.id === layer.id); if (l) l.baseColor = e.target.value; })} /></label>
                      <label>Ponta <input type="color" value={layer.tipColor} onChange={(e) => mutate('Cor ponta vegetação', (p) => { const l = p.vegetationLayers?.find((x) => x.id === layer.id); if (l) l.tipColor = e.target.value; })} /></label>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* 7. ÁUDIO ESPACIAL */}
        {activeTab === 'spatialAudio' && (
          <div className="systems-section">
            <div className="systems-actions-row">
              <button
                type="button"
                className="systems-btn primary"
                onClick={() =>
                  mutate('Novo emissor espacial', (p) => {
                    const em: SpatialAudioEmitterConfig = {
                      id: uid('sa_'),
                      name: `Emissor ${(p.spatialEmitters?.length ?? 0) + 1}`,
                      enabled: true,
                      objectId: null,
                      position: [0, 1, 0],
                      clipId: null,
                      category: 'sfx',
                      volume: 0.7,
                      pitch: 1,
                      loop: true,
                      spatialize: true,
                      refDistance: 2.5,
                      maxDistance: 55,
                      rolloffFactor: 1.2,
                      distanceModel: 'inverse',
                      coneInnerDeg: 360,
                      coneOuterDeg: 360,
                      coneOuterGain: 0,
                      dopplerFactor: 0.4,
                      occlusion: 0,
                      reverbSend: 0.35,
                      synthPreset: 'wind',
                    };
                    p.spatialEmitters = [...(p.spatialEmitters ?? []), em];
                  })
                }
              >
                <PrismIcons.Plus size={11} /> Novo Emissor 3D
              </button>
              <button
                type="button"
                className={`systems-btn${audioPreview ? ' danger' : ''}`}
                onClick={() => {
                  const next = !audioPreview;
                  setAudioPreview(next);
                  emitSystemAction('previewSpatialAudio', { active: next });
                }}
              >
                {audioPreview ? 'Parar Áudio 3D' : 'Ouvir Preview 3D'}
              </button>
              <label className="systems-inline-ctrl">Reverb
                <select
                  className="systems-select-sm"
                  value={reverbPreset}
                  onChange={(e) => {
                    const r = e.target.value as ReverbPreset;
                    setReverbPreset(r);
                    emitSystemAction('setReverbPreset', { preset: r });
                  }}
                >
                  <option value="none">Nenhum</option>
                  <option value="room">Sala</option>
                  <option value="hall">Salão</option>
                  <option value="cave">Caverna</option>
                  <option value="forest">Floresta</option>
                  <option value="canyon">Cânion</option>
                </select>
              </label>
            </div>
            <div className="systems-list">
              {spatialEmitters.length === 0 ? (
                <div className="systems-hint">Adicione emissores 3D HRTF com presets sintetizados reais (vento, água, fogo, chuva, motor, alarme, drone).</div>
              ) : (
                spatialEmitters.map((em) => (
                  <div key={em.id} className="systems-card">
                    <div className="systems-card-head">
                      <label className="systems-toggle">
                        <input
                          type="checkbox"
                          checked={em.enabled}
                          onChange={(e) => mutate('Emissor ativo', (p) => { const x = p.spatialEmitters?.find((k) => k.id === em.id); if (x) x.enabled = e.target.checked; })}
                        />
                        <strong>{em.name}</strong>
                      </label>
                      <button type="button" className="systems-icon-btn" onClick={() => mutate('Remover emissor', (p) => { p.spatialEmitters = (p.spatialEmitters ?? []).filter((k) => k.id !== em.id); })}>
                        <PrismIcons.Trash size={11} />
                      </button>
                    </div>
                    <div className="systems-controls-grid">
                      <label>Preset
                        <select className="systems-select-sm" value={em.synthPreset ?? 'wind'} onChange={(e) => mutate('Preset áudio', (p) => { const x = p.spatialEmitters?.find((k) => k.id === em.id); if (x) x.synthPreset = e.target.value as SpatialAudioEmitterConfig['synthPreset']; })}>
                          <option value="wind">Vento</option>
                          <option value="water">Água</option>
                          <option value="fire">Fogo</option>
                          <option value="rain">Chuva</option>
                          <option value="engine">Motor</option>
                          <option value="alarm">Alarme</option>
                          <option value="drone">Drone</option>
                        </select>
                      </label>
                      <label>Vol <input type="range" min={0} max={1.5} step={0.05} value={em.volume} onChange={(e) => mutate('Volume emissor', (p) => { const x = p.spatialEmitters?.find((k) => k.id === em.id); if (x) x.volume = Number(e.target.value); })} /></label>
                      <label>Oclusão <input type="range" min={0} max={1} step={0.05} value={em.occlusion} onChange={(e) => mutate('Oclusão áudio', (p) => { const x = p.spatialEmitters?.find((k) => k.id === em.id); if (x) x.occlusion = Number(e.target.value); })} /></label>
                      <label>Reverb <input type="range" min={0} max={1} step={0.05} value={em.reverbSend} onChange={(e) => mutate('Reverb emissor', (p) => { const x = p.spatialEmitters?.find((k) => k.id === em.id); if (x) x.reverbSend = Number(e.target.value); })} /></label>
                      <label>X <input type="number" className="systems-num" value={em.position[0]} onChange={(e) => mutate('Posição áudio', (p) => { const x = p.spatialEmitters?.find((k) => k.id === em.id); if (x) x.position = [Number(e.target.value) || 0, x.position[1], x.position[2]]; })} /></label>
                      <label>Z <input type="number" className="systems-num" value={em.position[2]} onChange={(e) => mutate('Posição áudio', (p) => { const x = p.spatialEmitters?.find((k) => k.id === em.id); if (x) x.position = [x.position[0], x.position[1], Number(e.target.value) || 0]; })} /></label>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* 8. STREAMING DE MUNDO ABERTO */}
        {activeTab === 'worldStreaming' && (
          <div className="systems-section">
            <div className="systems-controls-grid">
              <label className="systems-toggle">
                <input
                  type="checkbox"
                  checked={streamingCfg.enabled}
                  onChange={(e) => mutate('World Streaming', (p) => { p.worldStreaming = { ...streamingCfg, enabled: e.target.checked }; })}
                />
                <span>Ativar Streaming</span>
              </label>
              <label className="systems-toggle">
                <input
                  type="checkbox"
                  checked={streamingCfg.autoGenerateTerrain}
                  onChange={(e) => mutate('Gerar chunks', (p) => { p.worldStreaming = { ...streamingCfg, autoGenerateTerrain: e.target.checked }; })}
                />
                <span>Terreno Procedural</span>
              </label>
              <label>Chunk (m) <input type="number" className="systems-num" value={streamingCfg.chunkSize} onChange={(e) => mutate('Chunk size', (p) => { p.worldStreaming = { ...streamingCfg, chunkSize: Math.max(16, Number(e.target.value) || 32) }; })} /></label>
              <label>Raio Ativo <input type="number" min={1} max={10} className="systems-num" value={streamingCfg.activeRadius} onChange={(e) => mutate('Raio ativo', (p) => { p.worldStreaming = { ...streamingCfg, activeRadius: Math.max(1, Number(e.target.value) || 2) }; })} /></label>
              <label>Prefetch <input type="number" min={1} max={12} className="systems-num" value={streamingCfg.prefetchRadius} onChange={(e) => mutate('Prefetch', (p) => { p.worldStreaming = { ...streamingCfg, prefetchRadius: Math.max(1, Number(e.target.value) || 3) }; })} /></label>
              <label>Memória (MB) <input type="number" min={32} className="systems-num" value={streamingCfg.memoryBudgetMb} onChange={(e) => mutate('Budget memória', (p) => { p.worldStreaming = { ...streamingCfg, memoryBudgetMb: Math.max(32, Number(e.target.value) || 128) }; })} /></label>
              <label>Seed <input type="number" className="systems-num" value={streamingCfg.seed} onChange={(e) => mutate('Seed mundo', (p) => { p.worldStreaming = { ...streamingCfg, seed: Number(e.target.value) || 0 }; })} /></label>
            </div>
            <div className="systems-kv-grid">
              {Object.entries(currentMod?.metrics ?? {}).map(([k, v]) => (
                <div key={k} className="systems-kv"><span>{k}</span><b>{String(v)}</b></div>
              ))}
              <div className="systems-kv"><span>Chunks listados</span><b>{chunks.length}</b></div>
            </div>
          </div>
        )}

        {/* 9. ILUMINAÇÃO GLOBAL */}
        {activeTab === 'globalIllumination' && (
          <div className="systems-section">
            <div className="systems-actions-row">
              <button type="button" className="systems-btn primary" onClick={() => emitSystemAction('rebakeGI')}>
                <PrismIcons.Refresh size={11} /> Rebake GI
              </button>
              <label className="systems-toggle">
                <input
                  type="checkbox"
                  checked={giCfg.enabled}
                  onChange={(e) => mutate('GI ativo', (p) => { p.globalIllumination = { ...giCfg, enabled: e.target.checked }; })}
                />
                <span>Ativar Iluminação Global</span>
              </label>
            </div>
            <div className="systems-controls-grid">
              <label>Modo
                <select className="systems-select-sm" value={giCfg.mode} onChange={(e) => mutate('Modo GI', (p) => { p.globalIllumination = { ...giCfg, mode: e.target.value as GIQualityMode }; })}>
                  <option value="off">Off</option>
                  <option value="fast">Fast (Android)</option>
                  <option value="balanced">Balanced</option>
                  <option value="ultra">Ultra (PC)</option>
                </select>
              </label>
              <label>Intensidade <input type="range" min={0} max={2.5} step={0.05} value={giCfg.intensity} onChange={(e) => mutate('Intensidade GI', (p) => { p.globalIllumination = { ...giCfg, intensity: Number(e.target.value) }; })} /></label>
              <label>Rebotes <input type="number" min={1} max={8} className="systems-num" value={giCfg.bounceCount} onChange={(e) => mutate('Rebotes GI', (p) => { p.globalIllumination = { ...giCfg, bounceCount: Math.max(1, Number(e.target.value) || 1) }; })} /></label>
              <label>Emissivo <input type="range" min={0} max={3} step={0.1} value={giCfg.emissiveBoost} onChange={(e) => mutate('Boost emissivo', (p) => { p.globalIllumination = { ...giCfg, emissiveBoost: Number(e.target.value) }; })} /></label>
              <label>Céu <input type="color" value={giCfg.skyColor} onChange={(e) => mutate('Cor céu GI', (p) => { p.globalIllumination = { ...giCfg, skyColor: e.target.value }; })} /></label>
              <label>Solo <input type="color" value={giCfg.groundColor} onChange={(e) => mutate('Cor solo GI', (p) => { p.globalIllumination = { ...giCfg, groundColor: e.target.value }; })} /></label>
            </div>
            <div className="systems-kv-grid">
              {Object.entries(currentMod?.metrics ?? {}).map(([k, v]) => (
                <div key={k} className="systems-kv"><span>{k}</span><b>{String(v)}</b></div>
              ))}
            </div>
          </div>
        )}

        {/* 10. PROFILING */}
        {activeTab === 'profiler' && <ProfilerPanel />}
      </div>
    </div>
  );
}
