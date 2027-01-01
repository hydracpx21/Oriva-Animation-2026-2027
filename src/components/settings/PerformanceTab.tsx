import { useEffect, useMemo, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import {
  useSettings,
  type PerformanceProfileId,
  type SettingsTab,
} from '../../settings/settingsStore';
import {
  PERFORMANCE_PRESETS,
  detectDeviceCapabilities,
  getLivePerformanceSnapshot,
  triggerGlobalMemoryCleanup,
  type ConcretePerformanceProfileId,
  type LivePerformanceSnapshot,
  type MemoryCleanupResult,
  type ReflectionProbeQuality,
} from '../../engine/core/performanceOptimizer';
import { cinematicAudio } from '../../audio/cinematicAudio';

function ToggleRow({
  title,
  desc,
  checked,
  onChange,
}: {
  title: string;
  desc: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="settings-row">
      <div>
        <b>{title}</b>
        <span>{desc}</span>
      </div>
      <button
        type="button"
        className={`switch${checked ? ' on' : ''}`}
        aria-pressed={checked}
        aria-label={title}
        onClick={() => onChange(!checked)}
      />
    </div>
  );
}

function RangeRow({
  title,
  desc,
  value,
  min,
  max,
  step,
  suffix = '',
  onChange,
}: {
  title: string;
  desc: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (next: number) => void;
}) {
  const decimals = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return (
    <div className="settings-row settings-range-row">
      <div>
        <b>{title}</b>
        <span>{desc}</span>
      </div>
      <div className="settings-range-ctrl">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <span className="settings-range-val">{value.toFixed(decimals)}{suffix}</span>
      </div>
    </div>
  );
}

const PROFILE_CARDS: Array<{
  id: Exclude<PerformanceProfileId, 'custom'>;
  title: string;
  desc: string;
}> = [
  { id: 'auto', title: 'Automático', desc: 'Ajusta conforme o hardware detectado.' },
  { id: 'ultra-low', title: 'Ultra Leve', desc: 'Android fraco / PC antigo.' },
  { id: 'eco', title: 'Economia', desc: 'Notebooks e celulares médios.' },
  { id: 'balanced', title: 'Equilibrado', desc: 'Nitidez e consumo moderado.' },
  { id: 'quality', title: 'Alta Qualidade', desc: 'GPU dedicada e máxima fidelidade.' },
];

export function PerformanceTab({
  onSaved,
  onNavigateTab,
}: {
  onSaved: () => void;
  onNavigateTab: (tab: SettingsTab) => void;
}) {
  const perf = useSettings((s) => s.performance);
  const updatePerformancePrefs = useSettings((s) => s.updatePerformancePrefs);
  const applyPerformanceProfile = useSettings((s) => s.applyPerformanceProfile);

  const [refreshTick, setRefreshTick] = useState(0);
  const [live, setLive] = useState<LivePerformanceSnapshot>(() => getLivePerformanceSnapshot());
  const [cleanupResult, setCleanupResult] = useState<MemoryCleanupResult | null>(null);

  const caps = useMemo(() => detectDeviceCapabilities(refreshTick > 0), [refreshTick]);

  useEffect(() => {
    setLive(getLivePerformanceSnapshot());
    const id = window.setInterval(() => {
      setLive(getLivePerformanceSnapshot());
    }, 1200);
    return () => window.clearInterval(id);
  }, []);

  const choose = (action: () => void) => {
    cinematicAudio.prime();
    cinematicAudio.play('click');
    action();
    onSaved();
  };

  const handleCleanup = () => {
    cinematicAudio.prime();
    cinematicAudio.play('click');
    const res = triggerGlobalMemoryCleanup();
    setCleanupResult(res);
    setLive(getLivePerformanceSnapshot());
    onSaved();
  };

  const resolvedPresetId: ConcretePerformanceProfileId =
    perf.profile === 'auto'
      ? caps.recommendedProfile
      : perf.profile === 'custom'
        ? 'balanced'
        : perf.profile;
  const activePreset = PERFORMANCE_PRESETS[resolvedPresetId];

  const hostLabel =
    live.activeHost === 'game'
      ? 'Jogo em execução'
      : live.activeHost === 'editor'
        ? 'Editor 3D ativo'
        : 'Aguardando viewport';

  return (
    <div className="settings-stack">
      {/* 1. Detecção do Dispositivo */}
      <section className="settings-section">
        <div className="settings-section-head">
          <h3>Detecção do Dispositivo &amp; Recomendação</h3>
          <p>Capacidades reais detectadas em Android, PC ou notebook para sugerir o melhor equilíbrio.</p>
        </div>
        <div className="gpu-info-grid">
          <div className="gpu-info-cell">
            <span>Classificação</span>
            <b>{caps.deviceClassLabel}</b>
          </div>
          <div className="gpu-info-cell">
            <span>Perfil Recomendado</span>
            <b>{caps.recommendedLabel}</b>
          </div>
          <div className="gpu-info-cell">
            <span>CPU</span>
            <b>{caps.cpuCores} núcleos</b>
          </div>
          <div className="gpu-info-cell">
            <span>RAM Reportada</span>
            <b>{caps.ramGb !== null ? `${caps.ramGb} GB` : 'Não exposta pelo navegador'}</b>
          </div>
          <div className="gpu-info-cell">
            <span>GPU / Renderizador</span>
            <b title={caps.gpuRenderer}>{caps.gpuRenderer}</b>
          </div>
          <div className="gpu-info-cell">
            <span>API &amp; Limites</span>
            <b>{caps.isWebGL2 ? 'WebGL 2.0' : 'WebGL 1.0'} · Tex {caps.maxTextureSize} px · Aniso {caps.maxAnisotropy}x</b>
          </div>
        </div>
        <div className="perf-reasons-box">
          <ul>
            {caps.reasons.map((reason, idx) => (
              <li key={idx}>{reason}</li>
            ))}
          </ul>
        </div>
        <div className="settings-apply-bar">
          <button
            type="button"
            className="btn small primary"
            onClick={() => choose(() => applyPerformanceProfile(caps.recommendedProfile))}
          >
            <PrismIcons.Rocket size={12} /> Aplicar Recomendado ({caps.recommendedLabel})
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => setRefreshTick((n) => n + 1)}
          >
            <PrismIcons.Refresh size={12} /> Reanalisar Hardware
          </button>
        </div>
      </section>

      {/* 2. Monitor em Tempo Real */}
      <section className="settings-section">
        <div className="settings-section-head">
          <h3>Monitor de RAM, VRAM &amp; Processamento</h3>
          <p>Leitura em tempo real ({hostLabel}) aplicada diretamente ao editor e aos jogos em execução.</p>
        </div>
        <div className="gpu-info-grid perf-stats-grid">
          <div className="gpu-info-cell">
            <span>FPS / Tempo de quadro</span>
            <b>{live.fps > 0 ? `${live.fps} FPS (${live.frameMs.toFixed(1)} ms)` : '—'}</b>
          </div>
          <div className="gpu-info-cell">
            <span>Escala dinâmica</span>
            <b>{Math.round(live.dynamicResFactor * 100)}%</b>
          </div>
          <div className="gpu-info-cell">
            <span>RAM (Heap JS)</span>
            <b>
              {live.ramUsedMb !== null
                ? `${live.ramUsedMb.toFixed(1)} MB${live.ramLimitMb ? ` / ${live.ramLimitMb} MB` : ''}`
                : 'Indisponível neste navegador'}
            </b>
          </div>
          <div className="gpu-info-cell">
            <span>VRAM Estimada</span>
            <b>{live.estimatedVramMb.toFixed(1)} MB / {perf.vramBudgetMb} MB</b>
          </div>
          <div className="gpu-info-cell">
            <span>Draw calls / Triângulos</span>
            <b>{live.drawCalls} calls · {live.triangles.toLocaleString('pt-BR')} tris</b>
          </div>
          <div className="gpu-info-cell">
            <span>Texturas / Geometrias</span>
            <b>{live.textures} tex · {live.geometries} geo · {live.culledMeshes} ocultas</b>
          </div>
        </div>
        <div className="settings-apply-bar">
          <button type="button" className="btn small" onClick={handleCleanup}>
            <PrismIcons.Trash size={12} /> Limpar Memória Agora
          </button>
          {cleanupResult && (
            <span className="perf-cleanup-msg">
              Liberados: {cleanupResult.freedTextures} textura(s), {cleanupResult.freedRegistryAssets} asset(s), {cleanupResult.freedShadowMaps} shadow map(s)
              {cleanupResult.freedPostBuffers ? ', buffers de pós-processamento' : ''}
              {cleanupResult.freedReflectionProbe ? ', probe de reflexão' : ''}.
            </span>
          )}
        </div>
      </section>

      {/* 3. Perfis de Desempenho */}
      <section className="settings-section">
        <div className="settings-section-head">
          <h3>Perfis de Desempenho</h3>
          <p>
            Escolha um perfil pronto ou personalize manualmente abaixo.
            {perf.profile === 'custom' && ' (Perfil atual: Personalizado)'}
          </p>
        </div>
        <div className="perf-profiles-grid">
          {PROFILE_CARDS.map((card) => {
            const active = perf.profile === card.id;
            return (
              <button
                key={card.id}
                type="button"
                className={`perf-profile-card${active ? ' is-active' : ''}`}
                onClick={() => choose(() => applyPerformanceProfile(card.id))}
              >
                <div className="perf-profile-head">
                  <b>{card.title}</b>
                  {card.id === caps.recommendedProfile && (
                    <span className="perf-rec-badge">Ideal</span>
                  )}
                </div>
                <span>{card.desc}</span>
              </button>
            );
          })}
        </div>
        <div className="perf-links-note">
          <span>
            Perfil base ativo: <b>{activePreset.label}</b> — texturas máx. {activePreset.resources.maxTextureSize} px, sombras {activePreset.rendering.shadowsEnabled ? `${activePreset.rendering.shadowMapSize}px` : 'desativadas'}, FPS alvo {activePreset.rendering.targetFps || 'Livre'}.
          </span>
          <div className="perf-links-actions">
            <button type="button" className="btn small" onClick={() => onNavigateTab('rendering')}>
              <PrismIcons.Layers3D size={12} /> Ajustar em Rendering
            </button>
            <button type="button" className="btn small" onClick={() => onNavigateTab('resources')}>
              <PrismIcons.Database size={12} /> Ajustar em Recursos
            </button>
          </div>
        </div>
      </section>

      {/* 4. Gerenciamento de RAM e VRAM */}
      <section className="settings-section">
        <div className="settings-section-head">
          <h3>Gerenciamento Inteligente de RAM &amp; VRAM</h3>
          <p>Libera automaticamente texturas órfãs, caches ociosos, probes e buffers acima do orçamento.</p>
        </div>
        <div className="settings-rows">
          <ToggleRow
            title="Limpeza automática de memória"
            desc="Monitora o orçamento de RAM/VRAM e descarta texturas e assets sem uso periodicamente."
            checked={perf.autoMemoryCleanup}
            onChange={(v) => choose(() => updatePerformancePrefs({ autoMemoryCleanup: v }))}
          />
          {perf.autoMemoryCleanup && (
            <RangeRow
              title="Intervalo de verificação"
              desc="Frequência com que o motor verifica o consumo de memória."
              value={perf.cleanupIntervalSec}
              min={10}
              max={180}
              step={5}
              suffix=" s"
              onChange={(v) => { updatePerformancePrefs({ cleanupIntervalSec: v }); onSaved(); }}
            />
          )}
          <RangeRow
            title="Orçamento de RAM (Heap JS)"
            desc="Acima de 85% deste limite, aciona limpeza imediata de recursos ociosos."
            value={perf.ramBudgetMb}
            min={128}
            max={2048}
            step={64}
            suffix=" MB"
            onChange={(v) => { updatePerformancePrefs({ ramBudgetMb: v }); onSaved(); }}
          />
          <RangeRow
            title="Orçamento de VRAM (GPU)"
            desc="Teto estimado para texturas e geometrias carregadas na GPU."
            value={perf.vramBudgetMb}
            min={128}
            max={2048}
            step={64}
            suffix=" MB"
            onChange={(v) => { updatePerformancePrefs({ vramBudgetMb: v }); onSaved(); }}
          />
        </div>
      </section>

      {/* 5. Carregamento de Recursos e Texturas */}
      <section className="settings-section">
        <div className="settings-section-head">
          <h3>Carregamento de Recursos &amp; Texturas</h3>
          <p>Reduz o consumo de memória no upload de texturas. Limite de resolução e filtro ficam em Recursos.</p>
        </div>
        <div className="settings-rows">
          <ToggleRow
            title="Redimensionamento automático de texturas (Streaming)"
            desc="Reduz imagens maiores que o limite definido em Recursos antes de enviá-las à VRAM."
            checked={perf.textureStreaming}
            onChange={(v) => choose(() => updatePerformancePrefs({ textureStreaming: v }))}
          />
          <ToggleRow
            title="Gerar Mipmaps"
            desc="Desativar economiza cerca de 33% de VRAM por textura em celulares Android e GPUs integradas."
            checked={perf.generateMipmaps}
            onChange={(v) => choose(() => updatePerformancePrefs({ generateMipmaps: v }))}
          />
          <ToggleRow
            title="Carregamento sob demanda (Lazy)"
            desc="Ignora a compilação de materiais e texturas usados apenas por objetos ocultos na cena."
            checked={perf.lazyResourceLoading}
            onChange={(v) => choose(() => updatePerformancePrefs({ lazyResourceLoading: v }))}
          />
        </div>
      </section>

      {/* 6. Otimização de CPU e GPU */}
      <section className="settings-section">
        <div className="settings-section-head">
          <h3>Otimização de CPU &amp; GPU</h3>
          <p>Escala dinâmica de resolução, banda de memória da GPU e redução de carga de simulações.</p>
        </div>
        <div className="settings-rows">
          <ToggleRow
            title="Resolução dinâmica adaptativa"
            desc="Ajusta automaticamente a escala de renderização quando o FPS cai e restaura quando sobra desempenho."
            checked={perf.dynamicResolution}
            onChange={(v) => choose(() => updatePerformancePrefs({ dynamicResolution: v }))}
          />
          {perf.dynamicResolution && (
            <>
              <RangeRow
                title="Escala mínima permitida"
                desc="Piso de nitidez para preservar legibilidade mesmo sob carga alta."
                value={perf.minResolutionScale}
                min={0.5}
                max={0.95}
                step={0.05}
                suffix="x"
                onChange={(v) => { updatePerformancePrefs({ minResolutionScale: v }); onSaved(); }}
              />
              <div className="settings-row">
                <div>
                  <b>FPS alvo da escala adaptativa</b>
                  <span>Quando o quadro demora mais que este alvo, a resolução recua suavemente.</span>
                </div>
                <div className="settings-segment">
                  {([30, 45, 60] as const).map((fps) => (
                    <button
                      key={fps}
                      type="button"
                      className={perf.adaptiveTargetFps === fps ? 'active' : ''}
                      onClick={() => choose(() => updatePerformancePrefs({ adaptiveTargetFps: fps }))}
                    >
                      {fps} FPS
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
          <ToggleRow
            title="Desativar MSAA interno do pós-processamento"
            desc="Remove o buffer 4x HalfFloat no EffectComposer — grande economia de GPU e VRAM em notebooks e Android."
            checked={perf.disablePostMsaa}
            onChange={(v) => choose(() => updatePerformancePrefs({ disablePostMsaa: v }))}
          />
          <ToggleRow
            title="Pausar simulações ocultas ou distantes"
            desc="Evita processar partículas, tecido, cabelo e VFX fora de vista ou muito longe da câmera."
            checked={perf.skipOffscreenSims}
            onChange={(v) => choose(() => updatePerformancePrefs({ skipOffscreenSims: v }))}
          />
          <ToggleRow
            title="Reduzir substeps de física em FPS baixo"
            desc="Limita a física a 1 substep automaticamente abaixo de 25 FPS para evitar travamentos em cadeia."
            checked={perf.physicsThrottleOnLowFps}
            onChange={(v) => choose(() => updatePerformancePrefs({ physicsThrottleOnLowFps: v }))}
          />
        </div>
      </section>

      {/* 7. Renderização e Processamento */}
      <section className="settings-section">
        <div className="settings-section-head">
          <h3>Otimização de Renderização &amp; Processamento</h3>
          <p>LOD automático de malhas, culling por distância, partículas, refração e probe de reflexos.</p>
        </div>
        <div className="settings-rows">
          <ToggleRow
            title="LOD automático de malhas (Level of Detail)"
            desc="Simplifica geometrias estáticas distantes e reduz custo de sombras automaticamente conforme o hardware."
            checked={perf.meshLodEnabled}
            onChange={(v) => choose(() => updatePerformancePrefs({ meshLodEnabled: v }))}
          />
          {perf.meshLodEnabled && (
            <RangeRow
              title="Multiplicador de distância LOD (Bias)"
              desc="Valores menores economizam mais GPU em celulares; maiores mantêm detalhe máximo por mais tempo."
              value={perf.lodBias}
              min={0.4}
              max={2}
              step={0.05}
              suffix="x"
              onChange={(v) => { updatePerformancePrefs({ lodBias: v }); onSaved(); }}
            />
          )}
          <ToggleRow
            title="Culling por distância da câmera"
            desc="Oculta temporariamente objetos comuns muito distantes (não afeta terreno, câmeras ou luzes)."
            checked={perf.distanceCullingEnabled}
            onChange={(v) => choose(() => updatePerformancePrefs({ distanceCullingEnabled: v }))}
          />
          {perf.distanceCullingEnabled && (
            <RangeRow
              title="Distância máxima de desenho"
              desc="Raio em metros a partir da câmera para manter objetos visíveis."
              value={perf.maxDrawDistance}
              min={20}
              max={1000}
              step={10}
              suffix=" m"
              onChange={(v) => { updatePerformancePrefs({ maxDrawDistance: v }); onSaved(); }}
            />
          )}
          <RangeRow
            title="Densidade de partículas &amp; VFX"
            desc="Escala a taxa de emissão de sistemas de partículas e emissores para manter FPS estável."
            value={perf.particleDensityScale}
            min={0.25}
            max={1.5}
            step={0.05}
            suffix="x"
            onChange={(v) => { updatePerformancePrefs({ particleDensityScale: v }); onSaved(); }}
          />
          <ToggleRow
            title="Refração física em materiais (Transmission)"
            desc="Quando desligado em dispositivos econômicos, vidros usam transparência Fresnel leve sem passe extra."
            checked={perf.transmissionEnabled}
            onChange={(v) => choose(() => updatePerformancePrefs({ transmissionEnabled: v }))}
          />
          <div className="settings-row">
            <div>
              <b>Qualidade dos reflexos em tempo real (Probe)</b>
              <span>Define a resolução e a frequência de atualização do CubeMap de ambiente.</span>
            </div>
            <div className="settings-segment">
              {([
                ['off', 'Off'],
                ['low', 'Baixa'],
                ['medium', 'Média'],
                ['high', 'Alta'],
              ] as Array<[ReflectionProbeQuality, string]>).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={perf.reflectionProbeQuality === id ? 'active' : ''}
                  onClick={() => choose(() => updatePerformancePrefs({ reflectionProbeQuality: id }))}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
