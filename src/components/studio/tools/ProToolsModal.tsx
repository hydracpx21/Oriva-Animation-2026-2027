import { useState } from 'react';
import {
  Activity, Camera, Crosshair, Layers, Server, Smile, Users, Wind,
} from 'lucide-react';
import { Modal } from '../../ui/controls';
import { MotionCapturePanel } from './MotionCapturePanel';
import { FacialAnimPanel } from './FacialAnimPanel';
import { ProceduralAnimPanel } from './ProceduralAnimPanel';
import { ClothHairPanel } from './ClothHairPanel';
import { CrowdPanel } from './CrowdPanel';
import { CameraTrackingPanel } from './CameraTrackingPanel';
import { CompositorPanel } from './CompositorPanel';
import { RenderFarmPanel } from './RenderFarmPanel';

export type ProToolTab =
  | 'mocap'
  | 'facial'
  | 'procedural'
  | 'clothHair'
  | 'crowd'
  | 'tracking'
  | 'compositor'
  | 'farm';

const TABS: Array<{ id: ProToolTab; label: string; icon: any }> = [
  { id: 'mocap', label: 'Motion Capture', icon: Camera },
  { id: 'facial', label: 'Facial', icon: Smile },
  { id: 'procedural', label: 'Procedural', icon: Activity },
  { id: 'clothHair', label: 'Tecido & Cabelo', icon: Wind },
  { id: 'crowd', label: 'Multidão', icon: Users },
  { id: 'tracking', label: 'Camera Tracking', icon: Crosshair },
  { id: 'compositor', label: 'Compositor', icon: Layers },
  { id: 'farm', label: 'Render Farm', icon: Server },
];

export function ProToolsModal({ initialTab, onClose }: { initialTab: ProToolTab; onClose: () => void }) {
  const [tab, setTab] = useState<ProToolTab>(initialTab);

  return (
    <Modal title="Ferramentas Pro (Controle Manual)" onClose={onClose} wide>
      <div className="pro-tools-shell">
        <div className="pro-tools-tabs">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`pro-tools-tab${tab === t.id ? ' active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              <t.icon size={13} />
              <span>{t.label}</span>
            </button>
          ))}
        </div>
        <div className="pro-tools-body">
          {tab === 'mocap' && <MotionCapturePanel />}
          {tab === 'facial' && <FacialAnimPanel />}
          {tab === 'procedural' && <ProceduralAnimPanel />}
          {tab === 'clothHair' && <ClothHairPanel />}
          {tab === 'crowd' && <CrowdPanel />}
          {tab === 'tracking' && <CameraTrackingPanel />}
          {tab === 'compositor' && <CompositorPanel />}
          {tab === 'farm' && <RenderFarmPanel />}
        </div>
      </div>
    </Modal>
  );
}
