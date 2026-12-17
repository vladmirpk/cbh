"use client";

import { useEffect, useRef, useState } from "react";

export function StlViewer({
  src,
  label = "3D model",
  className = "",
}: {
  src: string;
  label?: string;
  className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    const mount = host.current;
    if (!mount) return;
    let cancelled = false;
    let frame = 0;
    let renderer: import("three").WebGLRenderer | undefined;
    let controls: { dispose: () => void; update: () => void } | undefined;
    let resize: ResizeObserver | undefined;

    (async () => {
      try {
        const THREE = await import("three");
        const { STLLoader } = await import("three/addons/loaders/STLLoader.js");
        const { OrbitControls } = await import("three/addons/controls/OrbitControls.js");
        if (cancelled || !host.current) return;

        const scene = new THREE.Scene();
        scene.background = new THREE.Color("#071a4a");

        const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 4000);
        camera.position.set(380, 260, 420);

        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        host.current.appendChild(renderer.domElement);
        renderer.domElement.className = "h-full w-full touch-none";
        renderer.domElement.setAttribute("aria-label", label);

        scene.add(new THREE.AmbientLight(0xffffff, 0.72));
        const key = new THREE.DirectionalLight(0xfff4c2, 1.15);
        key.position.set(220, 320, 180);
        scene.add(key);
        const fill = new THREE.DirectionalLight(0x8fb4ff, 0.45);
        fill.position.set(-240, 80, -160);
        scene.add(fill);

        const floor = new THREE.Mesh(
          new THREE.CircleGeometry(260, 48),
          new THREE.MeshStandardMaterial({ color: 0x0c3c8c, roughness: 0.9, metalness: 0 }),
        );
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = -2;
        scene.add(floor);

        const geometry = await new STLLoader().loadAsync(src);
        if (cancelled) {
          geometry.dispose();
          return;
        }
        geometry.computeVertexNormals();
        geometry.center();
        const mesh = new THREE.Mesh(
          geometry,
          new THREE.MeshStandardMaterial({ color: 0xc46a3a, roughness: 0.68, metalness: 0.04 }),
        );
        mesh.rotation.x = -Math.PI / 2;
        scene.add(mesh);

        const orbit = new OrbitControls(camera, renderer.domElement);
        orbit.enableDamping = true;
        orbit.autoRotate = true;
        orbit.autoRotateSpeed = 1.1;
        orbit.enablePan = false;
        orbit.minDistance = 280;
        orbit.maxDistance = 760;
        orbit.target.set(0, 20, 0);
        controls = orbit;

        const fit = () => {
          if (!renderer || !host.current) return;
          const width = host.current.clientWidth || 1;
          const height = host.current.clientHeight || 1;
          camera.aspect = width / height;
          camera.updateProjectionMatrix();
          renderer.setSize(width, height, false);
        };
        fit();
        resize = new ResizeObserver(fit);
        resize.observe(host.current);

        const tick = () => {
          frame = requestAnimationFrame(tick);
          orbit.update();
          renderer?.render(scene, camera);
        };
        tick();
        setStatus("ready");
      } catch {
        if (!cancelled) setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      resize?.disconnect();
      controls?.dispose();
      renderer?.dispose();
      renderer?.domElement.remove();
    };
  }, [src, label]);

  return (
    <div className={`relative h-full w-full overflow-hidden bg-[#071a4a] ${className}`}>
      <div ref={host} className="h-full w-full" />
      <p className="pointer-events-none absolute bottom-3 left-3 rounded-full bg-[#071a4a]/75 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white">
        {status === "error" ? "3D view unavailable" : status === "loading" ? "Loading 3D" : "Drag to turn · 290 × 140 × 90 mm"}
      </p>
    </div>
  );
}
