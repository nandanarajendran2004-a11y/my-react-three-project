import * as THREE from "three";
import { useEffect, useRef, useState } from "react";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from "three-mesh-bvh";
import "./Gltfviewer.css";

// Extend THREE.js with BVH methods
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

// Constants
const HOLD_NUMBERS = [1, 2, 3];
const VOXEL_SIZE = 0.1;
const SCALE_FACTOR = 2;
const SPEED_MAP = { min: 0.001, max: 0.1 };
const RAYCASTER_DIRECTION = new THREE.Vector3(1, 0, 0);

// Reusable raycaster for BVH-accelerated point-in-mesh testing
const sharedRaycaster = new THREE.Raycaster();
const bvhMap = new WeakMap();

function isPointInsideMesh(point, mesh) {
    // Ensure BVH is built for all geometries in the mesh
    mesh.traverse((child) => {
        if (child.isMesh && child.geometry && !bvhMap.has(child)) {
            child.geometry.computeBoundsTree();
            bvhMap.set(child, child.geometry.boundsTree);
        }
    });
    
    // Use BVH-accelerated raycasting
    sharedRaycaster.set(point, RAYCASTER_DIRECTION);
    const intersects = sharedRaycaster.intersectObject(mesh, true);
    return intersects.length % 2 === 1;
}

function voxelizeHold(hold, voxelSize = VOXEL_SIZE) {
    const box = new THREE.Box3().setFromObject(hold);
    const voxels = [];
    const half = voxelSize / 2;
    const voxelCorners = [
        new THREE.Vector3(-half, -half, -half),
        new THREE.Vector3(half, -half, -half),
        new THREE.Vector3(-half, half, -half),
        new THREE.Vector3(half, half, -half),
        new THREE.Vector3(-half, -half, half),
        new THREE.Vector3(half, -half, half),
        new THREE.Vector3(-half, half, half),
        new THREE.Vector3(half, half, half)
    ];

    for (let x = box.min.x; x <= box.max.x; x += voxelSize) {
        for (let y = box.min.y; y <= box.max.y; y += voxelSize) {
            for (let z = box.min.z; z <= box.max.z; z += voxelSize) {
                let inside = true;
                for (const corner of voxelCorners) {
                    const testPoint = new THREE.Vector3(
                        x + corner.x,
                        y + corner.y,
                        z + corner.z
                    );
                    if (!isPointInsideMesh(testPoint, hold)) {
                        inside = false;
                        break;
                    }
                }
                if (inside) {
                    voxels.push(new THREE.Vector3(x, y, z));
                }
            }
        }
    }
    return voxels;
}

function createVoxelWater(voxels, voxelSize, shipGroup, planes) {
    const geometry = new THREE.BoxGeometry(voxelSize, voxelSize, voxelSize);
    const material = new THREE.MeshStandardMaterial({
        color: 0x0077be,
        opacity: 0.6,
        clippingPlanes: planes
    });

    const mesh = new THREE.InstancedMesh(geometry, material, voxels.length);
    mesh.frustumCulled = false; //prevent incorrect culling of the instanced voxel-water mesh
    const matrix = new THREE.Matrix4();
    const inverseMatrix = new THREE.Matrix4()
        .copy(shipGroup.matrixWorld)
        .invert();

    voxels.forEach((voxel, i) => {
        const localPosition = voxel.clone().applyMatrix4(inverseMatrix);
        matrix.setPosition(localPosition);
        mesh.setMatrixAt(i, matrix);
    });

    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = 0;
    return mesh;
}


export default function Gltfviewer() {
    const mountRef = useRef();
    const [clip, setClip] = useState({ x: 0, y: 0, z: 0 });

    // Initialize refs with constants
    const fillTargets = useRef(Object.fromEntries(HOLD_NUMBERS.map(n => [n, 0])));
    const isPausedRef = useRef(Object.fromEntries(HOLD_NUMBERS.map(n => [n, false])));

    const clippingPlanesRef = useRef([
        new THREE.Plane(new THREE.Vector3(0, -1, 0), 0),
        new THREE.Plane(new THREE.Vector3(1, 0, 0), 0),
        new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)
    ]);

    const boundsRef = useRef({
        min: new THREE.Vector3(),
        max: new THREE.Vector3()
    });

    const readyRef = useRef(false);
    const waterRef = useRef([]);
    const hatchCoverRef = useRef(null);
    const hullRef = useRef(null);
    const holdsRef = useRef([]);
    const activeHoldRef = useRef(null);
    const speedRef = useRef(0.03);
    const [showHatch, setShowHatch] = useState(false);
    const [showHull, setShowHull] = useState(false);
    const [speedUI, setSpeedUI] = useState(30);
    useEffect(() => {
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x0b1020);

        const shipGroup = new THREE.Group();
        scene.add(shipGroup);

        const camera = new THREE.PerspectiveCamera(
            75,
            window.innerWidth / window.innerHeight,
            0.1,
            1000
        );

        camera.position.set(5, 5, 5);
        camera.lookAt(0, 0, 0);

        const renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setSize(window.innerWidth, window.innerHeight);
        renderer.localClippingEnabled = true;
        mountRef.current.appendChild(renderer.domElement);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;

        scene.add(new THREE.AmbientLight(0xffffff, 1));

        const dirLight = new THREE.DirectionalLight(0xffffff, 2);
        dirLight.position.set(5, 5, 5);
        scene.add(dirLight);

        const planes = clippingPlanesRef.current;
        const raycaster = new THREE.Raycaster();
        const mouse = new THREE.Vector2();

        let selectedObject = null;
        let previousColor = null;

        const highlight = (object) => {
            if (!object) return;

            if (selectedObject) {
                selectedObject.material.color.set(previousColor);
            }

            selectedObject = object;
            previousColor = object.material.color.getHex();
            object.material.color.set(0x00ff00);
        };

        const onClick = (event) => {
            const rect = renderer.domElement.getBoundingClientRect();

            mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
            mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

            raycaster.setFromCamera(mouse, camera);

            const intersects = raycaster.intersectObjects(scene.children, true);

            if (intersects.length > 0) {
                const clicked = intersects[0].object;
                if (clicked.isMesh) highlight(clicked);
            }
        };

        renderer.domElement.addEventListener("click", onClick);

        const loader = new GLTFLoader();
        const modelFiles = HOLD_NUMBERS.map(n => `/models/DummyVessel1_Hold${n}.gltf`);
        let loadedCount = 0;


        modelFiles.forEach((file, index) => {
            loader.load(file, (gltf) => {
                const obj = gltf.scene;
                obj.rotation.x = -Math.PI / 2;
                obj.traverse((child) => {
                    if (child.isMesh) {
                        child.material = new THREE.MeshStandardMaterial({
                            color: "red",
                            side: THREE.DoubleSide,
                            transparent: true,
                            opacity: 0.5,
                            clippingPlanes: planes
                        });
                        
                        // Compute BVH for accelerated ray tracing
                        if (child.geometry) {
                            child.geometry.computeBoundsTree();
                            bvhMap.set(child, child.geometry.boundsTree);
                        }
                    }
                });

                const box = new THREE.Box3().setFromObject(obj);
                const size = box.getSize(new THREE.Vector3());
                const maxDim = Math.max(size.x, size.y, size.z);
                obj.scale.setScalar(SCALE_FACTOR / maxDim);
                obj.updateMatrixWorld(true);

                shipGroup.add(obj);
                obj.userData.holdNumber = index + 1;
                holdsRef.current.push(obj);
                loadedCount++;

                if (loadedCount === modelFiles.length) {
                    const shipBox = new THREE.Box3().setFromObject(shipGroup);
                    const center = shipBox.getCenter(new THREE.Vector3());
                    shipGroup.position.sub(center);
                    shipGroup.updateMatrixWorld(true);

                    // Build holds after positioning
                    holdsRef.current.forEach((hold) => {
                        const voxels = voxelizeHold(hold, VOXEL_SIZE);
                        voxels.sort((a, b) => a.y - b.y);
                        const waterMesh = createVoxelWater(voxels, VOXEL_SIZE, shipGroup, planes);
                        shipGroup.add(waterMesh);
                        waterRef.current.push({
                            holdNumber: hold.userData.holdNumber,
                            voxels,
                            mesh: waterMesh
                        });

                    });

                loader.load("/models/DummyVessel1_HatchCover.gltf", (gltf) => {
                    const hatch = gltf.scene;
                    hatch.rotation.x = -Math.PI / 2;  
                    hatch.traverse((child) => {
                        if (child.isMesh) {
                            child.material = new THREE.MeshStandardMaterial({
                                color: 0x888888,
                                side: THREE.DoubleSide,
                                // clippingPlanes: planes
                            });
                        }
                    });
                    // Same scaling as holds
                    // Add hatch to ship coordinate system first
                    shipGroup.add(hatch);

                    // Get hold bounds after they are already scaled
                    const holdsBox = new THREE.Box3();

                    holdsRef.current.forEach((hold) => {
                        const b = new THREE.Box3().setFromObject(hold);
                        holdsBox.union(b);
                    });
                    const holdsSize = holdsBox.getSize(new THREE.Vector3());
                   // Hatch original bounds
                    hatch.updateMatrixWorld(true);

                    const hatchBox = new THREE.Box3().setFromObject(hatch);
                    const hatchSize = hatchBox.getSize(new THREE.Vector3());


                    // Scale hatch to match hold width and length
                    const scaleX = holdsSize.x / hatchSize.x;
                    const scaleZ = holdsSize.z / hatchSize.z;

                    const hatchScale = Math.min(scaleX, scaleZ) * 0.94;

                    hatch.scale.setScalar(hatchScale);

                    hatch.updateMatrixWorld(true);


                    // Recalculate hatch bounds after scaling
                    const newHatchBox = new THREE.Box3()
                        .setFromObject(hatch);


                    const holdsCenter = holdsBox
                        .getCenter(new THREE.Vector3());

                    const hatchCenter = newHatchBox
                        .getCenter(new THREE.Vector3());

                    // Align hatch with holds
                    hatch.position.x += holdsCenter.x - hatchCenter.x;
                    hatch.position.z += holdsCenter.z - hatchCenter.z;

                    // Put hatch on top
                    hatch.position.y += 
                        holdsBox.max.y - newHatchBox.min.y;
                        hatch.position.y -= 0.4;
                        hatch.position.z -= 0.25;

                    hatch.visible = false;
                    hatchCoverRef.current = hatch;

                });

                loader.load("/models/DummyVessel1_Hull.gltf", (gltf) => {

                    const hull = gltf.scene;

                    hull.rotation.x = -Math.PI / 2;

                    hull.traverse((child) => {
                        if (child.isMesh) {
                            child.material = new THREE.MeshStandardMaterial({
                                color:0xFFB83239,
                                side: THREE.DoubleSide,
                                // transparent: true,
                                // opacity: 0.35,
                                // clippingPlanes: planes
                            });
                        }
                    });
                    // Add first so world transforms are correct
                // Add first so world transforms are correct
                shipGroup.add(hull);
                // Hold bounds
                const holdsBox = new THREE.Box3();

                holdsRef.current.forEach((hold) => {
                    holdsBox.union(
                        new THREE.Box3().setFromObject(hold)
                    );
                });

                // Hull original bounds
                hull.updateMatrixWorld(true);

                const hullBox = new THREE.Box3()
                    .setFromObject(hull);

                const hullSize = hullBox.getSize(new THREE.Vector3());
                const holdSize = holdsBox.getSize(new THREE.Vector3());


                // Make hull larger than holds
                const scaleX = holdSize.x / hullSize.x;
                const scaleY = holdSize.y / hullSize.y;
                const scaleZ = holdSize.z / hullSize.z;

                // Increase this number to give hull room around holds
                const hullPadding = 1.35;

                hull.scale.set(
                    scaleX * hullPadding-0.02,
                    scaleY * hullPadding,
                    scaleZ * hullPadding
                );

                hull.updateMatrixWorld(true);


                // Align after scaling
                const newHullBox = new THREE.Box3()
                    .setFromObject(hull);


                const hullCenter = newHullBox
                    .getCenter(new THREE.Vector3());

                const holdCenter = holdsBox
                    .getCenter(new THREE.Vector3());


                // Match position
                hull.position.x += holdCenter.x - hullCenter.x;
                hull.position.z += holdCenter.z - hullCenter.z;


                // Move hull down so holds are inside
                hull.position.y += 
                    (holdCenter.y - hullCenter.y) - 0.01;


                hull.updateMatrixWorld(true);
                hull.visible = false;   // hidden initially
                hullRef.current = hull;
            });
                    // Set final bounds
                    const finalBox = new THREE.Box3().setFromObject(shipGroup);
                    boundsRef.current.min.copy(finalBox.min);
                    boundsRef.current.max.copy(finalBox.max);

                    const { min, max } = finalBox;
                    planes[0].normal.set(0, -1, 0);
                    planes[0].constant = -min.y;
                    planes[1].normal.set(1, 0, 0);
                    planes[1].constant = -min.x;
                    planes[2].normal.set(0, 0, 1);
                    planes[2].constant = -min.z;

                    renderer.localClippingEnabled = true;
                    readyRef.current = true;
                }
            });
        });

        const animate = () => {
            requestAnimationFrame(animate);

            controls.target.set(0, 0, 0);
            controls.update();

            //smooth fill animation
            waterRef.current.forEach((water) => {

                const target = fillTargets.current[water.holdNumber] ?? 0;
                const current = water.mesh.userData.fill || 0;

                let next;
                if (isPausedRef.current[water.holdNumber]) {
                    next = current; // freeze this hold only
                } else {
                    next = THREE.MathUtils.lerp(
                        current,
                        target,
                        speedRef.current
                    );
                }

                water.mesh.userData.fill = next;
                applyVoxelFill(water, next);
            });
            if (readyRef.current) {
                renderer.render(scene, camera);
            }
        };

        animate();

        const handleResize = () => {
            camera.aspect = window.innerWidth / window.innerHeight;
            camera.updateProjectionMatrix();
            renderer.setSize(window.innerWidth, window.innerHeight);
        };

        window.addEventListener("resize", handleResize);

        return () => {
            window.removeEventListener("resize", handleResize);
            renderer.domElement.removeEventListener("click", onClick);
            
            // Dispose BVH structures
            holdsRef.current.forEach((hold) => {
                hold.traverse((child) => {
                    if (child.isMesh && child.geometry) {
                        child.geometry.disposeBoundsTree();
                    }
                });
            });
            
            renderer.dispose();
            mountRef.current?.removeChild(renderer.domElement);
        };
    }, []);
    useEffect(() => {

        if (hatchCoverRef.current) {
            hatchCoverRef.current.visible = showHatch;
        }

    }, [showHatch]);
    useEffect(() => {

        if (hullRef.current) {
            hullRef.current.visible = showHull;
        }

    }, [showHull]);
    const handleAction = (action) => {
        if (action.startsWith("fillHold")) {
            const holdNum = parseInt(action.replace("fillHold", ""));
            activeHoldRef.current = holdNum;
            isPausedRef.current[holdNum] = false;
            fillTargets.current[holdNum] = 100;
        } else if (action === "reset") {
            fillTargets.current = Object.fromEntries(HOLD_NUMBERS.map(n => [n, 0]));
            isPausedRef.current = Object.fromEntries(HOLD_NUMBERS.map(n => [n, false]));
            waterRef.current.forEach(w => {
                w.mesh.userData.fill = 0;
            });
        } else if (action === "stop") {
            const hold = activeHoldRef.current;
            if (hold) {
                isPausedRef.current[hold] = !isPausedRef.current[hold];
            }
        }
    };

    const handleClipChange = (axis, value) => {
        setClip(prev => {
            const updated = { ...prev, [axis]: Number(value) };
            const planes = clippingPlanesRef.current;
            const { min, max } = boundsRef.current;

            planes[0].constant = -(min.y + (max.y - min.y) * (updated.y / 100));
            planes[1].constant = -(min.x + (max.x - min.x) * (updated.x / 100));
            planes[2].constant = -(min.z + (max.z - min.z) * (updated.z / 100));
            return updated;
        });
    };

    const applyVoxelFill = (water, percent) => {
        const visibleCount = Math.floor(water.voxels.length * percent / 100);
        water.mesh.count = visibleCount;
        water.mesh.instanceMatrix.needsUpdate = true;
    };

    const handleSpeedChange = (value) => {
        const v = Number(value);
        setSpeedUI(v);
        speedRef.current = THREE.MathUtils.mapLinear(v, 0, 100, SPEED_MAP.min, SPEED_MAP.max);
    };
            

    return (
        <div className="viewer-container">

            {/* Three.js canvas mount */}
            <div
                ref={mountRef}
                className="three-canvas"
            />

            {/* Control panel */}
            <div className="control-panel">

                <div className="panel-title">
                    Hold Controls
                </div>


                {/* Clip sliders */}
                {["x", "y", "z"].map(ax => (
                    <div className="slider-block" key={ax}>

                        <div className="slider-row">

                            <span className="slider-label">
                                {ax} Clip
                            </span>

                            <span className="slider-value">
                                {clip[ax]}%
                            </span>

                        </div>
                        <input
                            type="range"
                            min={0}
                            max={100}
                            value={clip[ax]}
                            onChange={
                                e => handleClipChange(ax, e.target.value)
                            }
                        />

                    </div>
                ))}
                {/* Speed slider */}
                <div className="slider-block">

                    <div className="slider-row">

                        <span className="slider-label">
                            Fill Speed
                        </span>

                        <span className="slider-value">
                            {speedUI}%
                        </span>

                    </div>
                    <input
                        type="range"
                        min={0}
                        max={100}
                        defaultValue={30}
                        onChange={
                            e => handleSpeedChange(e.target.value)
                        }
                    />

                </div>
                {/* Buttons */}
                <div className="button-section">

                    {HOLD_NUMBERS.map(n => (

                        <button
                            key={n}
                            className="fill-button"
                            onClick={() =>
                                handleAction(`fillHold${n}`)
                            }
                        >
                            ▶ Fill Hold {n}

                        </button>
                    ))}
                    <div className="action-buttons">
                        <button
                            className="pause-button"
                            onClick={() =>
                                handleAction("stop")
                            }
                        >
                            ⏸ Pause
                        </button>
                        <button
                            className="reset-button"
                            onClick={() =>
                                handleAction("reset")
                            }
                        >
                            ↺ Reset
                        </button>
                    </div>
                </div>
                <button
                    className="fill-button"
                    onClick={() => setShowHatch(prev => !prev)}
                >
                    {showHatch ? "Hide Hatch Cover" : "Show Hatch Cover"}
                </button>
                <button
                    className="fill-button"
                    onClick={() => setShowHull(prev => !prev)}
                >
                    {showHull ? "Hide Hull" : "Show Hull"}
                </button>
            </div>
        </div>
    );
}