import { useEffect, useRef, useState } from 'react';
import { disableTilt, enableTilt, recenterTilt, touchState } from './controls/touch';

const STEER_PX = 90; // finger travel for full lock

/** On-screen controls: steering pad (left), brake + throttle pedals (right), tilt toggle. */
export function TouchControls() {
  const [visible, setVisible] = useState(() => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches);
  const [tilt, setTilt] = useState(false);
  const [knob, setKnob] = useState(0);
  const origin = useRef<number | null>(null);

  useEffect(() => {
    const show = () => setVisible(true);
    window.addEventListener('touchstart', show, { once: true });
    return () => window.removeEventListener('touchstart', show);
  }, []);
  useEffect(() => () => disableTilt(), []);

  if (!visible) return null;

  const mark = () => (touchState.last = performance.now());

  const steerDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    origin.current = e.clientX;
    mark();
  };
  const steerMove = (e: React.PointerEvent) => {
    if (origin.current === null) return;
    const v = Math.max(-1, Math.min(1, -(e.clientX - origin.current) / STEER_PX));
    touchState.steer = v;
    setKnob(v);
    mark();
  };
  const steerUp = () => {
    origin.current = null;
    touchState.steer = 0;
    setKnob(0);
    mark();
  };

  const pedal = (key: 'throttle' | 'brake') => ({
    onPointerDown: (e: React.PointerEvent) => {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      touchState[key] = true;
      mark();
    },
    onPointerUp: () => {
      touchState[key] = false;
      mark();
    },
    onPointerCancel: () => {
      touchState[key] = false;
    },
  });

  const toggleTilt = async () => {
    if (tilt) {
      disableTilt();
      setTilt(false);
    } else if (await enableTilt()) setTilt(true);
    else alertBox('Tilt steering is not available on this device / browser.');
  };

  return (
    <div className="touch">
      {!tilt ? (
        <div className="steer-pad" onPointerDown={steerDown} onPointerMove={steerMove} onPointerUp={steerUp} onPointerCancel={steerUp}>
          <div className="steer-track">
            <div className="steer-knob" style={{ transform: `translateX(${-knob * STEER_PX}px)` }} />
          </div>
          <span>drag to steer</span>
        </div>
      ) : (
        <button className="tilt-recenter" onClick={recenterTilt}>
          Re-center tilt
        </button>
      )}
      <div className="pedals">
        <button className="pedal brake" {...pedal('brake')}>
          BRAKE
        </button>
        <button className="pedal throttle" {...pedal('throttle')}>
          GAS
        </button>
      </div>
      <button className={`tilt-toggle ${tilt ? 'on' : ''}`} onClick={toggleTilt}>
        {tilt ? 'Tilt: ON' : 'Tilt steering'}
      </button>
    </div>
  );
}

// Avoid window.alert (blocks the page); a short-lived toast instead.
function alertBox(msg: string) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}
