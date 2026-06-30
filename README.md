# Water Hold Simulation

A React + Three.js application for visualizing water filling inside ship cargo holds using voxel-based volume simulation.

## Overview

This project simulates water filling inside multiple ship cargo holds. The application loads 3D hold geometry from OBJ files, calculates the internal volume of each hold using voxelization, and progressively fills the holds with animated water voxels.
Unlike simple scaling-based water effects, this implementation creates a volumetric representation of the hold by generating small cubic elements (voxels) that conform to the actual internal geometry.
The system uses BVH (Bounding Volume Hierarchy) accelerated raycasting to efficiently detect whether voxel positions exist inside the hold geometry. The generated voxels are rendered using Three.js InstancedMesh to provide optimized real-time visualization with large numbers of water elements.

## Features

### Water Filling Simulation

* Progressive water filling animation
* Independent filling control for 5 holds
* Pause and resume filling
* Reset simulation state
* Adjustable fill speed

## Voxel-Based Representation

* Automatic voxelization of hold geometry
* Internal volume detection using raycasting
* Eight-corner voxel validation
* BVH accelerated ray-triangle intersection testing
* Bottom-to-top voxel sorting for realistic filling
* Efficient rendering using Three.js InstancedMesh

## BVH Accelerated Voxel Validation

The hold geometry is composed of many triangles. Testing every voxel corner against every triangle would be computationally expensive.
To improve performance, a Bounding Volume Hierarchy (BVH) is created for the mesh geometry.
The BVH organizes triangles into a tree of bounding boxes. During raycasting:
* The ray first checks larger bounding boxes.
* If a bounding box is not intersected, the entire branch is skipped.
* Smaller bounding regions are tested only when necessary.
* Triangle intersection tests are performed only in relevant leaf nodes.
This reduces the number of triangle checks and speeds up the voxelization process.

## Inside / Outside Detection

Each candidate voxel is validated by testing its eight corner points.
For every corner point:
1. A ray is projected through the hold mesh.
2. The number of intersections with the mesh surface is counted.
3. The odd-even rule determines whether the point is inside or outside.
If the ray intersects the mesh an odd number of times, the point is considered inside. If the intersection count is even, the point is considered outside.
A voxel is accepted only when all eight corner points are inside the hold geometry.

### Interactive 3D Viewer

* Orbit camera controls
* Zoom, rotate, and pan
* Object selection and highlighting
* Real-time rendering

### Clipping Planes

Inspect the interior of the ship using:
* X-axis clipping
* Y-axis clipping
* Z-axis clipping

## Technologies

* React
* Vite
* Three.js
* OBJLoader
* OrbitControls

## Installation

Clone the repository:

```bash
git clone https://github.com/your-username/water-hold-simulation.git
cd water-hold-simulation
```

Install dependencies:

```bash
npm install
```

Start development server:

```bash
npm run dev
```

Build for production:

```bash
npm run build
```

## Controls

### Hold Controls

* Fill Hold 1
* Fill Hold 2
* Fill Hold 3
* Fill Hold 4
* Fill Hold 5

### Simulation Controls

* Pause / Resume
* Reset
* Fill Speed Slider

### Section Controls

* X Clip
* Y Clip
* Z Clip

## Project Structure

```text
public/
└── models/
    └── grain_holds/
        ├── CH01.obj
        ├── CH02.obj
        ├── CH03.obj
        ├── CH04.obj
        └── CH05.obj

src/
├── Gltfviewer.jsx
├── Gltfviewer.css
├── App.jsx
└── main.jsx
```

## Simulation Process

1. Load ship hold geometry from OBJ files.
2. Convert the model into Three.js mesh geometry.
3. Generate a BVH structure for each hold mesh.
4. Calculate the bounding box of the hold.
5. Generate candidate voxel positions inside the bounding volume.
6. Test voxel corner points using raycasting.
7. Use the odd-even intersection rule to determine inside/outside points.
8. Store valid voxels that belong to the hold volume.
9. Sort voxels based on their Y-coordinate.
10. Create InstancedMesh water cubes.
11. Animate filling by increasing the visible voxel count.

## Future Enhancements

* BVH acceleration for voxelization
* Water surface generation
* Stability and flooding analysis
* Tank level indicators

