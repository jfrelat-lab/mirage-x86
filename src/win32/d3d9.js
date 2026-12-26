// d3d9.js — Direct3D 9 for MIRAGE-WIN32: d3d9.dll and d3dx9_24..43.dll, their COM objects made here.
// Each object a program gets is a pointer into guest memory to a vtable of stubs (dll.js's, trapping
// into the functions below, `this` their first argument), and the state behind it is a handle of the
// device model: PRISM's src/env/d3d9.js in a page (x.backend.d3d9()), which never reads guest memory —
// what a method points to is read here and handed over as typed arrays; headless, recordD3D9() below,
// which answers as a device would and remembers the calls.
//
// Layouts are d3d9.h's and d3dx9*.h's (Wine's include/ as the oracle): the vtables' orders, the
// structures (D3DPRESENT_PARAMETERS, D3DSURFACE_DESC, D3DVERTEXELEMENT9, D3DXCONSTANT_DESC), the
// HRESULTs. D3DXCompileShader compiles nothing: its "bytecode" is PRISM's blob — a version token, a
// comment holding 'PRSM', the entry point and the HLSL source, the end token — which PRISM's
// createPixelShader translates from the source.

import { textMesh } from './textmesh.js';
import { ppemForHeight } from './truetype.js';

const S_OK = 0, E_NOINTERFACE = 0x80004002, E_FAIL = 0x80004005, D3DERR_INVALIDCALL = 0x8876086c, D3DERR_NOTAVAILABLE = 0x8876086a;

// The vtables: each method's name and the signature of its arguments after `this` (a digit: that many
// 32-bit words; otherwise src/hle's letters, f a float by value).
const UNK = 'QueryInterface:2 AddRef:0 Release:0';
const RES = `${UNK} GetDevice:1 SetPrivateData:4 GetPrivateData:3 FreePrivateData:1 SetPriority:1 GetPriority:0 PreLoad:0 GetType:0`;
const BASETEX = `${RES} SetLOD:1 GetLOD:0 GetLevelCount:0 SetAutoGenFilterType:1 GetAutoGenFilterType:0 GenerateMipSubLevels:0`;
const VTABLES = {
  IDirect3D9: `${UNK} RegisterSoftwareDevice:1 GetAdapterCount:0 GetAdapterIdentifier:3 GetAdapterModeCount:2 EnumAdapterModes:4
    GetAdapterDisplayMode:2 CheckDeviceType:5 CheckDeviceFormat:6 CheckDeviceMultiSampleType:6 CheckDepthStencilMatch:5
    CheckDeviceFormatConversion:4 GetDeviceCaps:3 GetAdapterMonitor:1 CreateDevice:6`,
  IDirect3DDevice9: `${UNK} TestCooperativeLevel:0 GetAvailableTextureMem:0 EvictManagedResources:0 GetDirect3D:1 GetDeviceCaps:1
    GetDisplayMode:2 GetCreationParameters:1 SetCursorProperties:3 SetCursorPosition:3 ShowCursor:1 CreateAdditionalSwapChain:2
    GetSwapChain:2 GetNumberOfSwapChains:0 Reset:1 Present:4 GetBackBuffer:4 GetRasterStatus:2 SetDialogBoxMode:1 SetGammaRamp:3
    GetGammaRamp:2 CreateTexture:8 CreateVolumeTexture:9 CreateCubeTexture:7 CreateVertexBuffer:6 CreateIndexBuffer:6
    CreateRenderTarget:8 CreateDepthStencilSurface:8 UpdateSurface:4 UpdateTexture:2 GetRenderTargetData:2 GetFrontBufferData:2
    StretchRect:5 ColorFill:3 CreateOffscreenPlainSurface:6 SetRenderTarget:2 GetRenderTarget:2 SetDepthStencilSurface:1
    GetDepthStencilSurface:1 BeginScene:0 EndScene:0 Clear:upuufu SetTransform:2 GetTransform:2 MultiplyTransform:2 SetViewport:1
    GetViewport:1 SetMaterial:1 GetMaterial:1 SetLight:2 GetLight:2 LightEnable:2 GetLightEnable:2 SetClipPlane:2 GetClipPlane:2
    SetRenderState:2 GetRenderState:2 CreateStateBlock:2 BeginStateBlock:0 EndStateBlock:1 SetClipStatus:1 GetClipStatus:1
    GetTexture:2 SetTexture:2 GetTextureStageState:3 SetTextureStageState:3 GetSamplerState:3 SetSamplerState:3 ValidateDevice:1
    SetPaletteEntries:2 GetPaletteEntries:2 SetCurrentTexturePalette:1 GetCurrentTexturePalette:1 SetScissorRect:1 GetScissorRect:1
    SetSoftwareVertexProcessing:1 GetSoftwareVertexProcessing:0 SetNPatchMode:f GetNPatchMode:0 DrawPrimitive:3
    DrawIndexedPrimitive:6 DrawPrimitiveUP:4 DrawIndexedPrimitiveUP:8 ProcessVertices:6 CreateVertexDeclaration:2
    SetVertexDeclaration:1 GetVertexDeclaration:1 SetFVF:1 GetFVF:1 CreateVertexShader:2 SetVertexShader:1 GetVertexShader:1
    SetVertexShaderConstantF:3 GetVertexShaderConstantF:3 SetVertexShaderConstantI:3 GetVertexShaderConstantI:3
    SetVertexShaderConstantB:3 GetVertexShaderConstantB:3 SetStreamSource:4 GetStreamSource:4 SetStreamSourceFreq:2
    GetStreamSourceFreq:2 SetIndices:1 GetIndices:1 CreatePixelShader:2 SetPixelShader:1 GetPixelShader:1 SetPixelShaderConstantF:3
    GetPixelShaderConstantF:3 SetPixelShaderConstantI:3 GetPixelShaderConstantI:3 SetPixelShaderConstantB:3 GetPixelShaderConstantB:3
    DrawRectPatch:3 DrawTriPatch:3 DeletePatch:1 CreateQuery:2`,
  IDirect3DTexture9: `${BASETEX} GetLevelDesc:2 GetSurfaceLevel:2 LockRect:4 UnlockRect:1 AddDirtyRect:1`,
  IDirect3DCubeTexture9: `${BASETEX} GetLevelDesc:2 GetCubeMapSurface:3 LockRect:5 UnlockRect:2 AddDirtyRect:2`,
  IDirect3DVolumeTexture9: `${BASETEX} GetLevelDesc:2 GetVolumeLevel:2 LockBox:4 UnlockBox:1 AddDirtyBox:1`,
  IDirect3DSurface9: `${RES} GetContainer:2 GetDesc:1 LockRect:3 UnlockRect:0 GetDC:1 ReleaseDC:1`,
  IDirect3DSwapChain9: `${UNK} Present:5 GetFrontBufferData:1 GetBackBuffer:3 GetRasterStatus:1 GetDisplayMode:1 GetDevice:1 GetPresentParameters:1`,
  IDirect3DVertexBuffer9: `${RES} Lock:4 Unlock:0 GetDesc:1`,
  IDirect3DIndexBuffer9: `${RES} Lock:4 Unlock:0 GetDesc:1`,
  IDirect3DVertexShader9: `${UNK} GetDevice:1 GetFunction:2`,
  IDirect3DPixelShader9: `${UNK} GetDevice:1 GetFunction:2`,
  IDirect3DVertexDeclaration9: `${UNK} GetDevice:1 GetDeclaration:2`,
  IDirect3DQuery9: `${UNK} GetDevice:1 GetType:0 GetDataSize:0 Issue:1 GetData:3`,
  ID3DXBuffer: `${UNK} GetBufferPointer:0 GetBufferSize:0`,
  ID3DXConstantTable: `${UNK} GetBufferPointer:0 GetBufferSize:0 GetDesc:1 GetConstantDesc:3 GetSamplerIndex:1 GetConstant:2
    GetConstantByName:2 GetConstantElement:2 SetDefaults:1 SetValue:4 SetBool:3 SetBoolArray:4 SetInt:3 SetIntArray:4 SetFloat:ppf
    SetFloatArray:4 SetVector:3 SetVectorArray:4 SetMatrix:3 SetMatrixArray:4 SetMatrixPointerArray:4 SetMatrixTranspose:3
    SetMatrixTransposeArray:4 SetMatrixTransposePointerArray:4`,
  ID3DXMesh: `${UNK} DrawSubset:1 GetNumFaces:0 GetNumVertices:0 GetFVF:0 GetDeclaration:1 GetNumBytesPerVertex:0 GetOptions:0
    GetDevice:1 CloneMeshFVF:4 CloneMesh:4 GetVertexBuffer:1 GetIndexBuffer:1 LockVertexBuffer:2 UnlockVertexBuffer:0
    LockIndexBuffer:2 UnlockIndexBuffer:0 GetAttributeTable:2 ConvertPointRepsToAdjacency:2 ConvertAdjacencyToPointReps:2
    GenerateAdjacency:fp UpdateSemantics:1 LockAttributeBuffer:2 UnlockAttributeBuffer:0 Optimize:6 OptimizeInplace:5
    SetAttributeTable:2`,
  ID3DXTextureShader: `${UNK} GetFunction:1 GetConstantBuffer:1 GetDesc:1 GetConstantDesc:3 GetConstant:2 GetConstantByName:2
    GetConstantElement:2 SetDefaults:0 SetValue:3 SetBool:2 SetBoolArray:3 SetInt:2 SetIntArray:3 SetFloat:pf SetFloatArray:3
    SetVector:2 SetVectorArray:3 SetMatrix:2 SetMatrixArray:3 SetMatrixPointerArray:3 SetMatrixTranspose:2
    SetMatrixTransposeArray:3 SetMatrixTransposePointerArray:3`,
  ID3DXSkinInfo: `${UNK} SetBoneInfluence:4 SetBoneVertexInfluence:uuf GetNumBoneInfluences:1 GetBoneInfluence:3
    GetBoneVertexInfluence:4 GetMaxVertexInfluences:1 GetNumBones:0 FindBoneVertexInfluenceIndex:3 GetMaxFaceInfluences:3
    SetMinBoneInfluence:f GetMinBoneInfluence:0 SetBoneName:2 GetBoneName:1 SetBoneOffsetMatrix:2 GetBoneOffsetMatrix:1
    Clone:1 Remap:2 SetFVF:1 SetDeclaration:1 GetFVF:0 GetDeclaration:1 UpdateSkinnedMesh:4 ConvertToBlendedMesh:10
    ConvertToIndexedBlendedMesh:11`,
  ID3DXMatrixStack: `${UNK} Pop:0 Push:0 LoadIdentity:0 LoadMatrix:1 MultMatrix:1 MultMatrixLocal:1 RotateAxis:pf RotateAxisLocal:pf
    RotateYawPitchRoll:fff RotateYawPitchRollLocal:fff Scale:fff ScaleLocal:fff Translate:fff TranslateLocal:fff GetTop:0`,
};
/*
 * Direct3D 8's interfaces (d3d8.h, Wine's include/ the oracle): the same device model under other vtables.
 * Their methods translate what differs -- D3DPRESENT_PARAMETERS without MultiSampleQuality, D3DCAPS8 and
 * D3DADAPTER_IDENTIFIER8 shorter, the sampler states still texture stage states, a vertex shader handle
 * that is an FVF, SetIndices' base vertex index -- and call Direct3D 9's (IMPL8 below). GameMaker 8's
 * runner (2009; the Undertale demo) draws with them, fixed function and textures.
 */
const BASETEX8 = `${RES} SetLOD:1 GetLOD:0 GetLevelCount:0`;
Object.assign(VTABLES, {
  IDirect3D8: `${UNK} RegisterSoftwareDevice:1 GetAdapterCount:0 GetAdapterIdentifier:3 GetAdapterModeCount:1 EnumAdapterModes:3
    GetAdapterDisplayMode:2 CheckDeviceType:5 CheckDeviceFormat:6 CheckDeviceMultiSampleType:5 CheckDepthStencilMatch:5
    GetDeviceCaps:3 GetAdapterMonitor:1 CreateDevice:6`,
  IDirect3DDevice8: `${UNK} TestCooperativeLevel:0 GetAvailableTextureMem:0 ResourceManagerDiscardBytes:1 GetDirect3D:1 GetDeviceCaps:1
    GetDisplayMode:1 GetCreationParameters:1 SetCursorProperties:3 SetCursorPosition:3 ShowCursor:1 CreateAdditionalSwapChain:2
    Reset:1 Present:4 GetBackBuffer:3 GetRasterStatus:1 SetGammaRamp:2 GetGammaRamp:1 CreateTexture:7 CreateVolumeTexture:8
    CreateCubeTexture:6 CreateVertexBuffer:5 CreateIndexBuffer:5 CreateRenderTarget:6 CreateDepthStencilSurface:5
    CreateImageSurface:4 CopyRects:5 UpdateTexture:2 GetFrontBuffer:1 SetRenderTarget:2 GetRenderTarget:1
    GetDepthStencilSurface:1 BeginScene:0 EndScene:0 Clear:upuufu SetTransform:2 GetTransform:2 MultiplyTransform:2
    SetViewport:1 GetViewport:1 SetMaterial:1 GetMaterial:1 SetLight:2 GetLight:2 LightEnable:2 GetLightEnable:2
    SetClipPlane:2 GetClipPlane:2 SetRenderState:2 GetRenderState:2 BeginStateBlock:0 EndStateBlock:1 ApplyStateBlock:1
    CaptureStateBlock:1 DeleteStateBlock:1 CreateStateBlock:2 SetClipStatus:1 GetClipStatus:1 GetTexture:2 SetTexture:2
    GetTextureStageState:3 SetTextureStageState:3 ValidateDevice:1 GetInfo:3 SetPaletteEntries:2 GetPaletteEntries:2
    SetCurrentTexturePalette:1 GetCurrentTexturePalette:1 DrawPrimitive:3 DrawIndexedPrimitive:5 DrawPrimitiveUP:4
    DrawIndexedPrimitiveUP:8 ProcessVertices:5 CreateVertexShader:4 SetVertexShader:1 GetVertexShader:1 DeleteVertexShader:1
    SetVertexShaderConstant:3 GetVertexShaderConstant:3 GetVertexShaderDeclaration:3 GetVertexShaderFunction:3
    SetStreamSource:3 GetStreamSource:3 SetIndices:2 GetIndices:2 CreatePixelShader:2 SetPixelShader:1 GetPixelShader:1
    DeletePixelShader:1 SetPixelShaderConstant:3 GetPixelShaderConstant:3 GetPixelShaderFunction:3 DrawRectPatch:3
    DrawTriPatch:3 DeletePatch:1`,
  IDirect3DTexture8: `${BASETEX8} GetLevelDesc:2 GetSurfaceLevel:2 LockRect:4 UnlockRect:1 AddDirtyRect:1`,
  IDirect3DVolumeTexture8: `${BASETEX8} GetLevelDesc:2 GetVolumeLevel:2 LockBox:4 UnlockBox:1 AddDirtyBox:1`,
  IDirect3DCubeTexture8: `${BASETEX8} GetLevelDesc:2 GetCubeMapSurface:3 LockRect:5 UnlockRect:2 AddDirtyRect:2`,
  IDirect3DSurface8: `${UNK} GetDevice:1 SetPrivateData:4 GetPrivateData:3 FreePrivateData:1 GetContainer:2 GetDesc:1 LockRect:3 UnlockRect:0`,
  IDirect3DSwapChain8: `${UNK} Present:4 GetBackBuffer:3`,
  IDirect3DVertexBuffer8: `${RES} Lock:4 Unlock:0 GetDesc:1`,
  IDirect3DIndexBuffer8: `${RES} Lock:4 Unlock:0 GetDesc:1`,
});
const sigOf = (s) => 'p' + (/^\d+$/.test(s) ? 'u'.repeat(+s) : s);
/*
 * D3DX9_24..43.DLL'S EXPORTS, in the order that numbers them: each version exports its names with
 * ordinals 1 to N in ASCII order. Crinkler's /RANGE imports a range of a DLL by ordinal after the first
 * name, so the numbering is part of the interface: Stiletto (2009) called D3DXAssembleShader where it
 * meant D3DXCreateSkinInfoFVF while the ordinals were ours. The names, without their "D3DX", are Wine's
 * dlls/d3dx9_NN/d3dx9_NN.spec (stubs included): every version's, and the versions a name is not in all of.
 */
const D3DX_NAMES = `
  AssembleShader AssembleShaderFromFileA AssembleShaderFromFileW AssembleShaderFromResourceA
  AssembleShaderFromResourceW BoxBoundProbe CheckCubeTextureRequirements CheckTextureRequirements CheckVersion
  CheckVolumeTextureRequirements CleanMesh ColorAdjustContrast ColorAdjustSaturation CompileShader
  CompileShaderFromFileA CompileShaderFromFileW CompileShaderFromResourceA CompileShaderFromResourceW
  ComputeBoundingBox ComputeBoundingSphere ComputeIMTFromPerTexelSignal ComputeIMTFromPerVertexSignal
  ComputeIMTFromSignal ComputeIMTFromTexture ComputeNormalMap ComputeNormals ComputeTangent ComputeTangentFrame
  ComputeTangentFrameEx ConcatenateMeshes ConvertMeshSubsetToSingleStrip ConvertMeshSubsetToStrips CpuOptimizations
  CreateAnimationController CreateBox CreateBuffer CreateCompressedAnimationSet CreateCubeTexture
  CreateCubeTextureFromFileA CreateCubeTextureFromFileExA CreateCubeTextureFromFileExW
  CreateCubeTextureFromFileInMemory CreateCubeTextureFromFileInMemoryEx CreateCubeTextureFromFileW
  CreateCubeTextureFromResourceA CreateCubeTextureFromResourceExA CreateCubeTextureFromResourceExW
  CreateCubeTextureFromResourceW CreateCylinder CreateEffect CreateEffectCompiler CreateEffectCompilerFromFileA
  CreateEffectCompilerFromFileW CreateEffectCompilerFromResourceA CreateEffectCompilerFromResourceW CreateEffectEx
  CreateEffectFromFileA CreateEffectFromFileExA CreateEffectFromFileExW CreateEffectFromFileW
  CreateEffectFromResourceA CreateEffectFromResourceExA CreateEffectFromResourceExW CreateEffectFromResourceW
  CreateEffectPool CreateFontA CreateFontIndirectA CreateFontIndirectW CreateFontW CreateFragmentLinker
  CreateFragmentLinkerEx CreateKeyframedAnimationSet CreateLine CreateMatrixStack CreateMesh CreateMeshFVF
  CreateNPatchMesh CreatePMeshFromStream CreatePRTBuffer CreatePRTBufferTex CreatePRTCompBuffer CreatePRTEngine
  CreatePatchMesh CreatePolygon CreateRenderToEnvMap CreateRenderToSurface CreateSPMesh CreateSkinInfo
  CreateSkinInfoFVF CreateSkinInfoFromBlendedMesh CreateSphere CreateSprite CreateTeapot CreateTextA CreateTextW
  CreateTexture CreateTextureFromFileA CreateTextureFromFileExA CreateTextureFromFileExW
  CreateTextureFromFileInMemory CreateTextureFromFileInMemoryEx CreateTextureFromFileW CreateTextureFromResourceA
  CreateTextureFromResourceExA CreateTextureFromResourceExW CreateTextureFromResourceW CreateTextureGutterHelper
  CreateTextureShader CreateTorus CreateVolumeTexture CreateVolumeTextureFromFileA CreateVolumeTextureFromFileExA
  CreateVolumeTextureFromFileExW CreateVolumeTextureFromFileInMemory CreateVolumeTextureFromFileInMemoryEx
  CreateVolumeTextureFromFileW CreateVolumeTextureFromResourceA CreateVolumeTextureFromResourceExA
  CreateVolumeTextureFromResourceExW CreateVolumeTextureFromResourceW DebugMute DeclaratorFromFVF DisassembleEffect
  DisassembleShader FVFFromDeclarator FileCreate FillCubeTexture FillCubeTextureTX FillTexture FillTextureTX
  FillVolumeTexture FillVolumeTextureTX FilterTexture FindShaderComment Float16To32Array Float32To16Array
  FrameAppendChild FrameCalculateBoundingSphere FrameDestroy FrameFind FrameNumNamedMatrices
  FrameRegisterNamedMatrices FresnelTerm GatherFragments GatherFragmentsFromFileA GatherFragmentsFromFileW
  GatherFragmentsFromResourceA GatherFragmentsFromResourceW GenerateOutputDecl GeneratePMesh GetDeclLength
  GetDeclVertexSize GetDriverLevel GetFVFVertexSize GetImageInfoFromFileA GetImageInfoFromFileInMemory
  GetImageInfoFromFileW GetImageInfoFromResourceA GetImageInfoFromResourceW GetPixelShaderProfile
  GetShaderConstantTable GetShaderConstantTableEx GetShaderInputSemantics GetShaderOutputSemantics GetShaderSamplers
  GetShaderSize GetShaderVersion GetTargetDescByName GetTargetDescByVersion GetVertexShaderProfile Intersect
  IntersectSubset IntersectTri LoadMeshFromXA LoadMeshFromXInMemory LoadMeshFromXResource LoadMeshFromXW
  LoadMeshFromXof LoadMeshHierarchyFromXA LoadMeshHierarchyFromXInMemory LoadMeshHierarchyFromXW
  LoadPRTBufferFromFileA LoadPRTBufferFromFileW LoadPRTCompBufferFromFileA LoadPRTCompBufferFromFileW
  LoadPatchMeshFromXof LoadSkinMeshFromXof LoadSurfaceFromFileA LoadSurfaceFromFileInMemory LoadSurfaceFromFileW
  LoadSurfaceFromMemory LoadSurfaceFromResourceA LoadSurfaceFromResourceW LoadSurfaceFromSurface LoadVolumeFromFileA
  LoadVolumeFromFileInMemory LoadVolumeFromFileW LoadVolumeFromMemory LoadVolumeFromResourceA
  LoadVolumeFromResourceW LoadVolumeFromVolume MatrixAffineTransformation MatrixAffineTransformation2D
  MatrixDecompose MatrixDeterminant MatrixInverse MatrixLookAtLH MatrixLookAtRH MatrixMultiply
  MatrixMultiplyTranspose MatrixOrthoLH MatrixOrthoOffCenterLH MatrixOrthoOffCenterRH MatrixOrthoRH
  MatrixPerspectiveFovLH MatrixPerspectiveFovRH MatrixPerspectiveLH MatrixPerspectiveOffCenterLH
  MatrixPerspectiveOffCenterRH MatrixPerspectiveRH MatrixReflect MatrixRotationAxis MatrixRotationQuaternion
  MatrixRotationX MatrixRotationY MatrixRotationYawPitchRoll MatrixRotationZ MatrixScaling MatrixShadow
  MatrixTransformation MatrixTransformation2D MatrixTranslation MatrixTranspose OptimizeFaces OptimizeVertices
  PlaneFromPointNormal PlaneFromPoints PlaneIntersectLine PlaneNormalize PlaneTransform PlaneTransformArray
  PreprocessShader PreprocessShaderFromFileA PreprocessShaderFromFileW PreprocessShaderFromResourceA
  PreprocessShaderFromResourceW QuaternionBaryCentric QuaternionExp QuaternionInverse QuaternionLn
  QuaternionMultiply QuaternionNormalize QuaternionRotationAxis QuaternionRotationMatrix
  QuaternionRotationYawPitchRoll QuaternionSlerp QuaternionSquad QuaternionSquadSetup QuaternionToAxisAngle
  RectPatchSize SHAdd SHDot SHEvalConeLight SHEvalDirection SHEvalDirectionalLight SHEvalHemisphereLight
  SHEvalSphericalLight SHMultiply2 SHMultiply3 SHMultiply4 SHMultiply5 SHMultiply6 SHPRTCompSplitMeshSC
  SHPRTCompSuperCluster SHProjectCubeMap SHRotate SHRotateZ SHScale SaveMeshHierarchyToFileA
  SaveMeshHierarchyToFileW SaveMeshToXA SaveMeshToXW SavePRTBufferToFileA SavePRTBufferToFileW
  SavePRTCompBufferToFileA SavePRTCompBufferToFileW SaveSurfaceToFileA SaveSurfaceToFileInMemory SaveSurfaceToFileW
  SaveTextureToFileA SaveTextureToFileInMemory SaveTextureToFileW SaveVolumeToFileA SaveVolumeToFileInMemory
  SaveVolumeToFileW SimplifyMesh SphereBoundProbe SplitMesh TessellateNPatches TessellateRectPatch
  TessellateTriPatch TriPatchSize UVAtlasCreate UVAtlasPack UVAtlasPartition ValidMesh ValidPatchMesh
  Vec2BaryCentric Vec2CatmullRom Vec2Hermite Vec2Normalize Vec2Transform Vec2TransformArray Vec2TransformCoord
  Vec2TransformCoordArray Vec2TransformNormal Vec2TransformNormalArray Vec3BaryCentric Vec3CatmullRom Vec3Hermite
  Vec3Normalize Vec3Project Vec3ProjectArray Vec3Transform Vec3TransformArray Vec3TransformCoord
  Vec3TransformCoordArray Vec3TransformNormal Vec3TransformNormalArray Vec3Unproject Vec3UnprojectArray
  Vec4BaryCentric Vec4CatmullRom Vec4Cross Vec4Hermite Vec4Normalize Vec4Transform Vec4TransformArray WeldVertices`;
const D3DX_SPAN = {
  ComputeIMTFromPerTexelSignal: [26, 43], ComputeIMTFromPerVertexSignal: [26, 43], ComputeIMTFromSignal: [26, 43],
  ComputeIMTFromTexture: [26, 43], CpuOptimizations: [24, 30], CreateFragmentLinker: [24, 41],
  CreateFragmentLinkerEx: [36, 41], GatherFragments: [24, 41], GatherFragmentsFromFileA: [24, 41],
  GatherFragmentsFromFileW: [24, 41], GatherFragmentsFromResourceA: [24, 41],
  GatherFragmentsFromResourceW: [24, 41], GetShaderConstantTableEx: [36, 43], GetTargetDescByName: [24, 30],
  GetTargetDescByVersion: [24, 30], PreprocessShader: [28, 43], PreprocessShaderFromFileA: [28, 43],
  PreprocessShaderFromFileW: [28, 43], PreprocessShaderFromResourceA: [28, 43],
  PreprocessShaderFromResourceW: [28, 43], SHMultiply2: [32, 43], SHMultiply3: [32, 43], SHMultiply4: [32, 43],
  SHMultiply5: [32, 43], SHMultiply6: [32, 43], UVAtlasCreate: [25, 43], UVAtlasPack: [25, 43],
  UVAtlasPartition: [25, 43],
};
/*
 * DX8VB.DLL'S EXPORTS, in the order that numbers them (ordinal 1 first): DirectX 8 for Visual Basic, which
 * Windows XP installs, and the only DLL that exports D3DX's math -- prefixed VB_, D3DX8 being a static
 * library. Calodox's 4Ks (Synchroplastikum 2005, Polystreptikum 2007) load it by name, find
 * VB_D3DXVec3Add by hash and take the 104 functions that follow it by ordinal, so the numbering is the
 * interface. The order is Wine's dlls/dx8vb/dx8vb.spec, whose names are all stubs there.
 */
const DX8VB_NAMES = `
  Vec2Dot Vec2CCW Vec2Add Vec2Subtract Vec2Minimize Vec2Maximize Vec2Scale Vec2Lerp Vec2Normalize Vec2Hermite
  Vec2BaryCentric Vec2Transform Vec2TransformCoord Vec2TransformNormal Vec3Length Vec3LengthSq Vec3Dot Vec3Cross
  Vec3Add Vec3Subtract Vec3Minimize Vec3Maximize Vec3Scale Vec3Lerp Vec3Normalize Vec3Hermite Vec3BaryCentric
  Vec3Transform Vec3TransformCoord Vec3TransformNormal Vec4Length Vec4LengthSq Vec4Dot Vec4Add Vec4Subtract
  Vec4Minimize Vec4Maximize Vec4Scale Vec4Lerp Vec4Cross Vec4Normalize Vec4Hermite Vec4BaryCentric Vec4Transform
  MatrixIdentity MatrixIsIdentity MatrixfDeterminant MatrixMultiply MatrixTranspose MatrixInverse MatrixScaling
  MatrixTranslation MatrixRotationX MatrixRotationY MatrixRotationZ MatrixRotationAxis MatrixRotationQuaternion
  MatrixRotationYawPitchRoll MatrixTransformation MatrixAffineTransformation MatrixLookAtRH MatrixLookAtLH
  MatrixPerspectiveRH MatrixPerspectiveLH MatrixPerspectiveFovRH MatrixPerspectiveFovLH MatrixPerspectiveOffCenterRH
  MatrixPerspectiveOffCenterLH MatrixOrthoRH MatrixOrthoLH MatrixOrthoOffCenterRH MatrixOrthoOffCenterLH MatrixShadow
  MatrixReflect QuaternionLength QuaternionLengthSq QuaternionIdentity QuaternionIsIdentity QuaternionConjugate
  QuaternionToAxisAngle QuaternionRotationMatrix QuaternionRotationAxis QuaternionRotationYawPitchRoll
  QuaternionMultiply QuaternionNormalize QuaternionInverse QuaternionLn QuaternionExp QuaternionSlerp QuaternionSquad
  QuaternionBaryCentric PlaneDot PlaneDotCoord PlaneDotNormal PlaneNormalize PlaneIntersectLine PlaneFromPointNormal
  PlaneFromPoints PlaneTransform ColorNegative ColorAdd ColorSubtract ColorScale ColorModulate ColorLerp
  ColorAdjustSaturation ColorAdjustContrast Vec2Length Vec2LengthSq
  =D3DVertexBuffer8SetData =D3DVertexBuffer8GetData =D3DIndexBuffer8SetData =D3DIndexBuffer8GetData =DXLockArray8
  =DXUnlockArray8 =VB_NewBuffer =VB_AddDataToBuffer =VB_AddStringToBuffer =VB_GetDataFromBuffer =VB_GetStringFromBuffer
  Vec2CatmullRom Vec3CatmullRom Vec4CatmullRom Vec3Project Vec3Unproject =VB_D3DColorRGBA =VB_D3DColorARGB
  =VB_D3DColorXRGB =VB_D3DColorMake QuaternionDot =D3DXMeshVertexBuffer8SetData =D3DXMeshVertexBuffer8GetData
  =D3DXMeshIndexBuffer8SetData =D3DXMeshIndexBuffer8GetData =DXCopyMemory =DllCanUnloadNow =DllGetClassObject
  =DllRegisterServer =DllUnregisterServer`.trim().split(/\s+/).map((n) => (n[0] === '=' ? n.slice(1) : `VB_D3DX${n}`));

const METHODS = Object.fromEntries(Object.entries(VTABLES).map(([i, s]) => [i, s.trim().split(/\s+/).map((t) => t.split(':'))]));

// Bytes a pixel of a D3DFORMAT takes (d3d9types.h's numbers).
const IDENTITY = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
const BPP = { 20: 3, 21: 4, 22: 4, 23: 2, 24: 2, 25: 2, 26: 2, 28: 1, 31: 4, 32: 4, 33: 4, 34: 4, 35: 4, 36: 8, 50: 1, 51: 2,
  111: 2, 112: 4, 113: 8, 114: 4, 115: 8, 116: 16 };
// The formats made of blocks, [width, height, bytes a block]: DXT1 to DXT5, YUY2 and UYVY.
const BLOCKS = { 0x31545844: [4, 4, 8], 0x32545844: [4, 4, 16], 0x33545844: [4, 4, 16], 0x34545844: [4, 4, 16], 0x35545844: [4, 4, 16], 0x32595559: [2, 1, 4], 0x59565955: [2, 1, 4] };
/** A level's layout as a program locks it: bytes a row (of pixels, or of blocks), rows, and where (px, py) starts. */
export const layoutOf = (format, w, h) => {
  const [bw, bh, bytes] = BLOCKS[format >>> 0] || [1, 1, BPP[format] || 4], pitch = Math.ceil(w / bw) * bytes;
  return { pitch, rows: Math.ceil(h / bh), at: (px, py) => Math.floor(py / bh) * pitch + Math.floor(px / bw) * bytes };
};
// Bytes a vertex of an FVF takes (D3DXGetFVFVertexSize): the position (XYZ, XYZRHW, XYZB1..5, XYZW), a
// normal, a point size, two colours, then each texture coordinate set's 1 to 4 floats.
export function fvfSize(fvf) {
  return fvfParts(fvf).reduce((n, [, size]) => n + size, 0);
}
/** An FVF's vertex as [name, bytes, offset] parts, in the order they are laid out. */
function fvfParts(fvf) {
  const out = [], add = (name, size) => out.push([name, size, out.reduce((n, [, s]) => n + s, 0)]);
  const pos = { 2: 12, 4: 16, 6: 16, 8: 20, 0xa: 24, 0xc: 28, 0xe: 32, 0x4002: 16 }[fvf & 0x400e];
  if (pos) add(`pos${fvf & 0x400e}`, pos);
  if (fvf & 0x10) add('normal', 12);
  if (fvf & 0x20) add('psize', 4);
  if (fvf & 0x40) add('diffuse', 4);
  if (fvf & 0x80) add('specular', 4);
  for (let i = 0; i < ((fvf >> 8) & 0xf); i++) add(`tex${i}`, 4 * [2, 3, 4, 1][(fvf >>> (16 + 2 * i)) & 3]);
  return out;
}
// A texel as a D3DFORMAT stores it, from four floats (r, g, b, a): unsigned normalized formats clamped
// and rounded, D3DCOLOR's bytes B, G, R, A; float16 and float32 as they are.
const half = (f) => {
  const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, f, true); const x = b.getUint32(0, true);
  const s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 112, m = x & 0x7fffff;
  if (((x >>> 23) & 0xff) === 0xff) return s | 0x7c00 | (m ? 0x200 : 0);
  if (e >= 31) return s | 0x7c00;
  if (e <= 0) return e < -10 ? s : s | Math.round((m | 0x800000) / 2 ** (14 - e));
  const r = (e << 10) | (m >>> 13), rest = m & 0x1fff;
  return s | (r + (rest > 0x1000 || (rest === 0x1000 && (r & 1)) ? 1 : 0));
};
const unorm = (f, max) => Math.round(Math.min(1, Math.max(0, f)) * max);
export function texel(format, [r, g, b, a], dv, off) {
  switch (format) {
    case 21: case 22: dv.setUint32(off, ((format === 22 ? 255 : unorm(a, 255)) << 24 | unorm(r, 255) << 16 | unorm(g, 255) << 8 | unorm(b, 255)) >>> 0, true); return;
    case 32: dv.setUint32(off, (unorm(a, 255) << 24 | unorm(b, 255) << 16 | unorm(g, 255) << 8 | unorm(r, 255)) >>> 0, true); return;
    case 28: dv.setUint8(off, unorm(a, 255)); return;
    case 50: dv.setUint8(off, unorm(r, 255)); return;
    case 111: dv.setUint16(off, half(r), true); return;
    case 112: dv.setUint16(off, half(r), true); dv.setUint16(off + 2, half(g), true); return;
    case 113: [r, g, b, a].forEach((v, i) => dv.setUint16(off + 2 * i, half(v), true)); return;
    case 114: dv.setFloat32(off, r, true); return;
    case 115: dv.setFloat32(off, r, true); dv.setFloat32(off + 4, g, true); return;
    case 116: [r, g, b, a].forEach((v, i) => dv.setFloat32(off + 4 * i, v, true)); return;
    default: throw new Error(`mirage-win32: a texel of D3DFORMAT ${format} is not made`);
  }
}
// Vertices a primitive count takes: D3DPRIMITIVETYPE 1 points .. 6 fan.
const VERTS = [0, (n) => n, (n) => 2 * n, (n) => n + 1, (n) => 3 * n, (n) => n + 2, (n) => n + 2];

/**
 * recordD3D9(): the device model's interface (PRISM's createD3D9's), answering as a device would —
 * handles, a D3DCAPS9 of a shader model 3 card, the display mode — and counting every call. For the
 * tests and the headless runs.
 */
export function recordD3D9() {
  let next = 1;
  const calls = new Map(), handle = () => next++;
  const count = (name) => calls.set(name, (calls.get(name) || 0) + 1);
  const dev = new Proxy({ calls, presents: 0, last: {} }, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k !== 'string') return undefined;
      return (...a) => {
        count(k); t.last[k] = a;
        if (k === 'present') t.presents++;
        if (/^(create|get(SurfaceLevel|BackBuffer|RenderTarget|DepthStencilSurface))/.test(k)) return handle();
        if (k === 'surfaceRead') return { bytes: new Uint8Array(16), pitch: 4 };
        return 0;
      };
    },
  });
  const caps = new Uint8Array(304), cv = new DataView(caps.buffer);
  cv.setUint32(88, 8192, true); cv.setUint32(92, 8192, true);            // MaxTextureWidth, MaxTextureHeight
  cv.setUint32(148, 8, true); cv.setUint32(152, 8, true);                // MaxTextureBlendStages, MaxSimultaneousTextures
  cv.setUint32(188, 16, true); cv.setUint32(192, 255, true);             // MaxStreams, MaxStreamStride
  cv.setUint32(196, 0xfffe0300, true); cv.setUint32(200, 256, true);     // VertexShaderVersion 3.0, MaxVertexShaderConst
  cv.setUint32(204, 0xffff0300, true);                                   // PixelShaderVersion 3.0
  return {
    device: dev, calls,
    getAdapterDisplayMode: () => ({ width: 1280, height: 720, refresh: 60, format: 22 }),
    checkDeviceFormat: () => S_OK, checkDeviceType: () => S_OK, getDeviceCaps: () => caps,
    createDevice(p) { count('createDevice'); dev.last.createDevice = [p]; return dev; },
    hlslConstants: () => [],
  };
}

/**
 * PRISM's HLSL blob (see the top): the profile's version token, 'PRSM', entry and source, the end. A
 * texture shader (tx_1_0, for D3DXFillTextureTX) has D3DX's 'TX' token, 0x5458 and its version.
 */
export function hlslBlob(profile, entry, source) {
  const m = /^(ps|vs|tx)_(\d)_(\d)/.exec(profile);
  if (!m) throw new Error(`mirage-win32: D3DXCompileShader: profile ${profile}`);
  const ver = ({ ps: 0xffff0000, vs: 0xfffe0000, tx: 0x54580000 })[m[1]] | (+m[2] << 8) | +m[3];
  const text = new TextEncoder().encode(`${entry}\0${source}\0`), n = 1 + Math.ceil(text.length / 4);
  const u = new Uint32Array(n + 3);
  u[0] = ver >>> 0; u[1] = (0xfffe | (n << 16)) >>> 0; u[2] = 0x4d535250;
  new Uint8Array(u.buffer, 12, text.length).set(text);
  u[n + 2] = 0xffff;
  return u;
}

/** The DWORDs of a shader's function: the version token to the end token, comments stepped over. */
function shaderTokens(x, p) {
  const out = [x.r32(p)], major = (out[0] >>> 8) & 0xff;
  for (let i = 1; i < 1 << 20;) {
    const t = x.r32(p + 4 * i);
    if (t === 0xffff) { out.push(t); break; }
    const n = (t & 0xffff) === 0xfffe ? t >>> 16 : major >= 2 ? (t >>> 24) & 0xf : 0;
    for (let k = 0; k <= n; k++) out.push(x.r32(p + 4 * (i + k)));
    i += n + 1;
  }
  return Uint32Array.from(out);
}

/** The Direct3D DLLs, made on `st` (user32's window state: the size a windowed device takes). */
export function d3d9Apis(st) {
  const objs = new Map();                                 // guest address -> { iface, ref, h, ... }
  const vtables = new Map();
  let d3d = null, arena = 0, arenaEnd = 0, lastPresent = -1;
  // d3dx9's and d3d9.dll's own addresses are above: Debris' 243 textures, kept there whole, wrote over d3d9.dll.
  const ARENA_TOP = 0x4f000000, arenaFree = [];
  const model = (x) => d3d || (d3d = x.backend.d3d9 ? x.backend.d3d9() : recordD3D9());
  // Guest memory for what a program locks, mapped as it is handed out.
  const galloc = (x, n) => {
    if (!arena) { arena = 0x38000000; arenaEnd = arena; }
    const len = Math.ceil(Math.max(n, 1) / 0x1000) * 0x1000, i = arenaFree.findIndex(([a, b]) => b - a >= len);
    if (i >= 0) {
      const p = arenaFree[i][0];
      if (arenaFree[i][1] - p === len) arenaFree.splice(i, 1); else arenaFree[i][0] += len;
      x.lx.mapRange(p, p + len, true); return p;
    }
    const p = arena; arena += len;
    if (arena > ARENA_TOP) throw new Error(`mirage-win32: Direct3D's memory for the program is full (${n} bytes asked)`);
    if (arena > arenaEnd) { x.lx.mapRange(arenaEnd, arena, true); arenaEnd = arena; }
    return p;
  };
  // Given back: its pages to the machine, its span joined with its free neighbours.
  const gfree = (x, p, n) => {
    const b = p + Math.ceil(Math.max(n, 1) / 0x1000) * 0x1000;
    x.lx.release(p, b);
    let i = arenaFree.findIndex(([s]) => s > p); if (i < 0) i = arenaFree.length;
    arenaFree.splice(i, 0, [p, b]);
    if (i + 1 < arenaFree.length && arenaFree[i + 1][0] === b) arenaFree[i][1] = arenaFree.splice(i + 1, 1)[0][1];
    if (i > 0 && arenaFree[i - 1][1] === p) arenaFree[i - 1][1] = arenaFree.splice(i, 1)[0][1];
  };
  // An object of a Direct3D 8 device (props.v8, or its device's) is made with the interface's 8 vtable,
  // d3d8.dll's; `base` keeps the 9 name the methods below test.
  const make = (x, iface, props = {}) => {
    const base = iface, v8 = props.v8 ?? (props.devPtr && objs.get(props.devPtr >>> 0) ? !!objs.get(props.devPtr >>> 0).v8 : false);
    if (v8 && METHODS[iface.replace(/9$/, '8')]) iface = iface.replace(/9$/, '8');
    if (!vtables.has(iface)) {
      const mod = x.win.load(/8$/.test(iface) ? 'd3d8.dll' : 'd3d9.dll'), ms = METHODS[iface], k = x.abi.slot, v = x.win.heapAlloc(ms.length * k);   // 8-byte entries on x64
      ms.forEach(([n], i) => x.abi.wr(v + k * i, mod.exports.get(`${iface}::${n}`)));
      vtables.set(iface, v);
    }
    const p = x.win.heapAlloc(16);
    x.abi.wr(p, vtables.get(iface));
    objs.set(p, { iface, base, ref: 1, ...props, v8 });
    return p;
  };
  const o = (p) => objs.get(p >>> 0);
  const h = (p) => (p ? o(p)?.h ?? 0 : 0);
  const byHandle = (x, dev, hd, iface, props) => {
    if (!hd) return 0;
    for (const [p, ob] of objs) if (ob.h === hd && ob.base === iface && ob.dev === dev) { ob.ref++; return p; }
    return make(x, iface, { h: hd, dev, ...props });
  };
  const floats = (x, p, n) => { const f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = x.f32(p + 4 * i); return f; };
  const u32s = (x, p, n) => { const u = new Uint32Array(n); for (let i = 0; i < n; i++) u[i] = x.r32(p + 4 * i); return u; };
  const NOT = (iface, n) => () => { throw new Error(`mirage-win32: ${iface}::${n} is not implemented`); };
  const surfDesc = (x, p, d) => { x.write(p, new Uint8Array(32)); x.w32(p, d.format); x.w32(p + 4, d.type || 1); x.w32(p + 8, d.usage || 0);
    x.w32(p + 12, d.pool || 0); x.w32(p + 24, d.w); x.w32(p + 28, d.h); return S_OK; };

  // A draw's vertices from the program's memory. With an FVF, a stride wider than the FVF's vertex (luxo4k
  // draws XYZ, 12 bytes, 16 apart) reads each vertex's elements where they are and skips the rest, as
  // Direct3D does; the vertices go to the model packed at the FVF's own size.
  const packed = (x, self, p, n, stride) => {
    const fvf = o(self).fvf, size = fvf ? fvfSize(fvf) : stride;
    if (!fvf || stride <= size) return [x.bytes(p, n * stride), stride];
    const out = new Uint8Array(n * size);
    for (let i = 0; i < n; i++) out.set(x.bytes(p + i * stride, size), i * size);
    return [out, size];
  };
  // ---- the methods ----------------------------------------------------------------------------------
  const unknown = {
    QueryInterface: (x, self, riid, pp) => { if (pp) x.abi.wr(pp, 0); return E_NOINTERFACE; },
    AddRef: (x, self) => ++o(self).ref,
    Release: (x, self) => {
      const ob = o(self); if (!ob) return 0;
      if (--ob.ref > 0) return ob.ref;
      if (ob.tex) { ob.ref = 0; return 0; }                // a texture's level lives as long as its texture
      // The device's own surfaces (its back buffer, its depth buffer, as GetBackBuffer, GetRenderTarget and
      // GetDepthStencilSurface hand them out) live as long as the device: GameMaker 8 releases the render
      // target it saved and set back, and the model's back buffer was deleted under the device.
      if (ob.implicit) { ob.ref = 0; return 0; }
      if (ob.h && ob.dev) ob.dev.release(ob.h);
      objs.delete(self >>> 0);
      return 0;
    },
  };
  const resource = {
    GetDevice: (x, self, pp) => { const d = o(self).devPtr; o(d).ref++; x.abi.wr(pp, d); return S_OK; },
    SetPrivateData: () => S_OK, GetPrivateData: () => D3DERR_NOTAVAILABLE, FreePrivateData: () => S_OK,
    SetPriority: () => 0, GetPriority: () => 0, PreLoad: () => 0,
    GetType: (x, self) => ({ IDirect3DSurface9: 1, IDirect3DTexture9: 3, IDirect3DVolumeTexture9: 4, IDirect3DCubeTexture9: 5, IDirect3DVertexBuffer9: 6, IDirect3DIndexBuffer9: 7 })[o(self).base],
    SetLOD: () => 0, GetLOD: () => 0, GetLevelCount: (x, self) => o(self).levels,
    SetAutoGenFilterType: () => S_OK, GetAutoGenFilterType: () => 2, GenerateMipSubLevels: () => 0,
  };
  const levelSize = (t, l) => [Math.max(1, t.w >> l), Math.max(1, t.h2 >> l)];
  // A lock: guest memory the program writes into, handed to the model at the unlock.
  // D3DPRESENT_PARAMETERS' k-th field: seven UINTs, then hDeviceWindow -- a pointer, 8-aligned and 8 bytes
  // on x64 -- then six more UINTs.
  const ppAt = (x, k) => (x.abi.slot === 4 || k < 7 ? 4 * k : k === 7 ? 32 : 40 + 4 * (k - 8));
  // D3DLOCKED_RECT: Pitch, then pBits (at 8 on x64).
  const lockRect = (x, ob, pLocked, pRect) => {
    const { pitch, rows, at } = layoutOf(ob.format, ob.w, ob.h);
    if (!ob.mem) {
      ob.mem = galloc(x, pitch * rows);
      if (ob.kept) { x.write(ob.mem, ob.kept); ob.kept = null; ob.stays = true; }
    }
    const r = pRect ? [x.r32(pRect) | 0, x.r32(pRect + 4) | 0, x.r32(pRect + 8) | 0, x.r32(pRect + 12) | 0] : null;
    ob.locked = r;
    x.w32(pLocked, pitch);
    x.abi.wr(pLocked + x.abi.slot, ob.mem + (r ? at(r[0], r[1]) : 0));
    return S_OK;
  };
  const unlockRect = (x, ob, write) => {
    if (!ob.mem) return S_OK;                              // unlocked already
    const { pitch, rows } = layoutOf(ob.format, ob.w, ob.h), r = ob.locked;
    const n = pitch * rows, b = x.bytes(ob.mem, n);
    write(r, b, pitch);
    ob.locked = undefined;
    // Unlocked, a large level leaves the program's memory until it is locked again; from then on it stays there (a
    // texture written every frame).
    if (n >= 0x10000 && !ob.stays) { ob.kept = Uint8Array.from(b); gfree(x, ob.mem, n); ob.mem = 0; }
    return S_OK;
  };
  const texture = {
    GetLevelDesc: (x, self, l, p) => { const t = o(self), [w, hh] = levelSize(t, l); return surfDesc(x, p, { format: t.format, usage: t.usage, pool: t.pool, w, h: hh }); },
    GetSurfaceLevel: (x, self, l, pp) => {
      const t = o(self); t.surfaces ??= [];
      if (!t.surfaces[l] || !objs.has(t.surfaces[l])) {
        const [w, hh] = levelSize(t, l);
        t.surfaces[l] = make(x, 'IDirect3DSurface9', { h: t.dev.getSurfaceLevel(t.h, l), dev: t.dev, devPtr: t.devPtr, tex: self, level: l, w, h2: hh, format: t.format, usage: t.usage, pool: t.pool });
        o(t.surfaces[l]).ref = 0;
      }
      o(t.surfaces[l]).ref++; x.abi.wr(pp, t.surfaces[l]); return S_OK;
    },
    LockRect: (x, self, l, pLocked, pRect) => { const t = o(self); t.lv ??= []; const [w, hh] = levelSize(t, l); t.lv[l] ??= { w, h: hh, format: t.format }; return lockRect(x, t.lv[l], pLocked, pRect); },
    UnlockRect: (x, self, l) => { const t = o(self); return unlockRect(x, t.lv[l], (r, b, pitch) => { captured(x, t, l, -1, b); t.dev.textureWrite(t.h, l, null, b, pitch); }); },
    AddDirtyRect: () => S_OK,
  };
  // Cube textures: six faces of square levels, locked face by face.
  const swapChain = {
    Present: (x, self, a, b, c, d, flags) => device.Present(x, o(self).devPtr, a, b, c, d),
    GetBackBuffer: (x, self, i, type, pp) => device.GetBackBuffer(x, o(self).devPtr, 0, i, type, pp),
    GetFrontBufferData: () => S_OK,
    GetRasterStatus: (x, self, p) => device.GetRasterStatus(x, o(self).devPtr, 0, p),
    GetDisplayMode: (x, self, p) => device.GetDisplayMode(x, o(self).devPtr, 0, p),
    GetDevice: (x, self, pp) => { const d = o(self).devPtr; o(d).ref++; x.abi.wr(pp, d); return S_OK; },
    GetPresentParameters: (x, self, p) => { const q = o(o(self).devPtr).params; x.write(p, new Uint8Array(56)); x.w32(p, q.width); x.w32(p + 4, q.height); x.w32(p + 8, q.backBufferFormat); x.w32(p + 12, q.backBufferCount); x.w32(p + 32, q.windowed ? 1 : 0); x.w32(p + 52, q.presentInterval || 0); return S_OK; },
  };
  const cube = {
    GetLevelDesc: (x, self, l, p) => { const t = o(self), [w] = levelSize(t, l); return surfDesc(x, p, { format: t.format, usage: t.usage, pool: t.pool, w, h: w }); },
    GetCubeMapSurface: (x, self, face, l, pp) => {
      const t = o(self), k = face * 32 + l, [w] = levelSize(t, l); t.surfaces ??= [];
      if (!t.surfaces[k] || !objs.has(t.surfaces[k])) {
        t.surfaces[k] = make(x, 'IDirect3DSurface9', { h: t.dev.getCubeMapSurface(t.h, face, l), dev: t.dev, devPtr: t.devPtr, tex: self, face, level: l, w, h2: w, format: t.format, usage: t.usage, pool: t.pool });
        o(t.surfaces[k]).ref = 0;
      }
      o(t.surfaces[k]).ref++; x.abi.wr(pp, t.surfaces[k]); return S_OK;
    },
    LockRect: (x, self, face, l, pLocked, pRect) => { const t = o(self), k = face * 32 + l; t.lv ??= []; const [w] = levelSize(t, l); t.lv[k] ??= { w, h: w, format: t.format }; return lockRect(x, t.lv[k], pLocked, pRect); },
    UnlockRect: (x, self, face, l) => { const t = o(self); return unlockRect(x, t.lv[face * 32 + l], (r, b, pitch) => { captured(x, t, l, face, b); t.dev.textureWrite(t.h, l, null, b, pitch, face); }); },
    AddDirtyRect: () => S_OK,
  };
  // Volume textures (fr-041 debris): a level locked whole or by a box, its slices one after another in guest memory.
  const volSize = (t, l) => [...levelSize(t, l), Math.max(1, t.d >> l)];
  const volume = {
    GetLevelDesc: (x, self, l, p) => { const t = o(self), [w, hh, d] = volSize(t, l); [t.format, 4, t.usage, t.pool, w, hh, d].forEach((v, i) => x.w32(p + 4 * i, v)); return S_OK; },   // D3DVOLUME_DESC
    LockBox: (x, self, l, pLocked, pBox) => {
      const t = o(self), [w, hh, d] = volSize(t, l), { pitch: row, rows, at: from } = layoutOf(t.format, w, hh), slice = row * rows;
      const lv = (t.lv ??= [])[l] ??= { mem: galloc(x, slice * d) };
      const at = pBox ? x.r32(pBox + 16) * slice + from(x.r32(pBox), x.r32(pBox + 4)) : 0;   // D3DBOX: left, top, right, bottom, front, back
      x.w32(pLocked, row); x.w32(pLocked + 4, slice); x.abi.wr(pLocked + 8, lv.mem + at); return S_OK;   // D3DLOCKED_BOX
    },
    UnlockBox: (x, self, l) => { const t = o(self), [w, hh, d] = volSize(t, l), { pitch: row, rows } = layoutOf(t.format, w, hh); t.dev.volumeWrite(t.h, l, x.bytes(t.lv[l].mem, row * rows * d), row, row * rows); return S_OK; },
    AddDirtyBox: () => S_OK,
  };
  // What a program wrote into a texture, as it unlocks it: for tools that compare it (tools/win32/run.mjs
  // MIRAGE_W32TEX), through the backend; nothing when the backend does not ask.
  let texSeq = 0;
  const captured = (x, t, level, face, bytes) => {
    if (!x.backend.textureCapture) return;
    const [w, h] = levelSize(t, level);
    x.backend.textureCapture({ seq: texSeq++, texture: t.h ?? t.id ?? 0, iface: face < 0 ? 'texture' : 'cube', face, level, w, h, format: t.format }, Uint8Array.from(bytes));
  };
  const surface = {
    GetContainer: (x, self, riid, pp) => { const s = o(self); if (!s.tex) return E_NOINTERFACE; o(s.tex).ref++; x.abi.wr(pp, s.tex); return S_OK; },
    GetDesc: (x, self, p) => { const s = o(self); return surfDesc(x, p, { format: s.format, usage: s.usage, pool: s.pool, w: s.w, h: s.h2 }); },
    LockRect: (x, self, pLocked, pRect) => {
      const s = o(self), lk = s.lk ??= { w: s.w, h: s.h2, format: s.format };
      const r = lockRect(x, lk, pLocked, pRect);
      if (!s.tex) { const { bytes, pitch } = s.dev.surfaceRead(s.h); for (let y = 0; y < s.h2; y++) x.write(lk.mem + y * s.w * (BPP[s.format] || 4), bytes.subarray(y * pitch, y * pitch + s.w * (BPP[s.format] || 4))); }
      return r;
    },
    UnlockRect: (x, self) => { const s = o(self); return unlockRect(x, s.lk, (r, b, pitch) => { if (s.tex) { captured(x, o(s.tex), s.level, -1, b); o(s.tex).dev.textureWrite(o(s.tex).h, s.level, null, b, pitch, s.face); } }); },
    GetDC: NOT('IDirect3DSurface9', 'GetDC'), ReleaseDC: NOT('IDirect3DSurface9', 'ReleaseDC'),
  };
  const buffer = {
    Lock: (x, self, off, size, pp, flags) => {
      const b = o(self);
      if (!b.mem) b.mem = galloc(x, b.length);
      b.lock = [off, size || b.length - off];
      x.abi.wr(pp, b.mem + off); return S_OK;
    },
    Unlock: (x, self) => { const b = o(self), [off, n] = b.lock; b.dev.bufferWrite(b.h, off, x.bytes(b.mem + off, n)); return S_OK; },
    GetDesc: (x, self, p) => { const b = o(self); x.write(p, new Uint8Array(24)); x.w32(p, b.format); x.w32(p + 4, b.base === 'IDirect3DVertexBuffer9' ? 6 : 7);
      x.w32(p + 8, b.usage); x.w32(p + 12, b.pool); x.w32(p + 16, b.length); if (b.base === 'IDirect3DVertexBuffer9') x.w32(p + 20, b.fvf); return S_OK; },
  };
  const shaderObj = {
    GetDevice: resource.GetDevice,
    GetFunction: (x, self, p, pSize) => { const s = o(self); if (p) x.write(p, new Uint8Array(s.tokens.buffer)); x.w32(pSize, s.tokens.length * 4); return S_OK; },
    GetDeclaration: (x, self, p, pN) => { const d = o(self); if (p) x.write(p, d.bytes); x.w32(pN, d.bytes.length / 8); return S_OK; },
  };
  const query = {
    GetDevice: resource.GetDevice, GetType: (x, self) => o(self).type, GetDataSize: () => 4, Issue: () => S_OK,
    GetData: (x, self, p, n) => { if (p && n >= 4) x.w32(p, 1); return S_OK; },          // an event: done
  };
  // The adapter's modes: the usual sizes and the desktop's, in X8R8G8B8 and R5G6B5, none in a format a screen does
  // not show. Unity 3 takes its window's size from those smaller than the desktop (0 by 0 when there are none).
  const screen = () => (st.modeSet || !st.desk ? { w: st.w || 640, h: st.h || 480 } : st.desk);
  const adapterModes = (...formats) => {
    const d = screen(), sizes = [[640, 480], [800, 600], [1024, 768], [1280, 720], [d.w, d.h]];
    const list = sizes.filter(([w, h], i) => sizes.findIndex(([a, b]) => a === w && b === h) === i).sort((a, b) => a[0] * a[1] - b[0] * b[1]);
    return formats.flatMap((f) => (f === 22 || f === 23 ? list.map(([w, h]) => [w, h, 60, f]) : []));
  };
  const enumMode = (x, list, i, p) => { if (i >= list.length) return D3DERR_INVALIDCALL; list[i].forEach((v, k) => x.w32(p + 4 * k, v)); return S_OK; };
  const d3d9 = {
    RegisterSoftwareDevice: () => E_FAIL, GetAdapterCount: () => 1,
    GetAdapterIdentifier: (x, self, ad, fl, p) => { x.write(p, new Uint8Array(1100)); x.write(p, new TextEncoder().encode('prism')); x.write(p + 512, new TextEncoder().encode('PRISM Direct3D 9 on WebGL2')); return S_OK; },
    GetAdapterModeCount: (x, self, ad, fmt) => adapterModes(fmt).length,
    EnumAdapterModes: (x, self, ad, fmt, i, p) => enumMode(x, adapterModes(fmt), i, p),
    GetAdapterDisplayMode: (x, self, ad, p) => { const m = model(x).getAdapterDisplayMode(), d = screen(); x.w32(p, d.w); x.w32(p + 4, d.h); x.w32(p + 8, m.refresh); x.w32(p + 12, m.format); return S_OK; },
    CheckDeviceType: (x, self, ...a) => model(x).checkDeviceType(...a),
    CheckDeviceFormat: (x, self, ad, type, afmt, usage, rtype, fmt) => model(x).checkDeviceFormat(afmt, usage, rtype, fmt),
    CheckDeviceMultiSampleType: (x, self, ad, type, fmt, win, ms, pQ) => { if (pQ) x.w32(pQ, 1); return ms <= 1 ? S_OK : D3DERR_NOTAVAILABLE; },
    CheckDepthStencilMatch: () => S_OK, CheckDeviceFormatConversion: () => S_OK,
    GetDeviceCaps: (x, self, ad, type, p) => { x.write(p, model(x).getDeviceCaps()); return S_OK; },
    GetAdapterMonitor: () => 1,
    // D3DPRESENT_PARAMETERS: a windowed device's zero size is its window's client area.
    CreateDevice: (x, self, ad, type, hwnd, flags, pp, ppDev, v8 = false) => {
      const r = (k) => x.r32(pp + ppAt(x, k)), windowed = !!r(8);
      let w = r(0), hh = r(1);
      if (!w || !hh) { w = st.w || 640; hh = st.h || 480; x.w32(pp, w); x.w32(pp + 4, hh); }
      const params = { width: w, height: hh, backBufferFormat: r(2) || 22, backBufferCount: r(3) || 1, autoDepthStencilFormat: r(9) ? r(10) : 0, windowed, presentInterval: r(13) };
      st.glWindow = r(7) || hwnd;                                      // its window (hDeviceWindow, else the focus window): where the picture goes
      if (x.backend.setVideoMode) x.backend.setVideoMode(w, hh, false);
      const dev = model(x).createDevice(params);
      const p = make(x, 'IDirect3DDevice9', { dev, d3d: self, params, created: [ad, type, hwnd, flags], v8 });
      o(p).devPtr = p;
      o(self).ref++;
      x.abi.wr(ppDev, p);
      return windowed ? S_OK : st.takeScreen(x, st.glWindow, w, hh, () => S_OK, 28);
    },
  };
  const D = (self) => o(self).dev;
  const res = (x, self, iface, hd, props) => { const p = make(x, iface, { h: hd, dev: D(self), devPtr: self, ...props }); return p; };
  const device = {
    TestCooperativeLevel: () => S_OK, GetAvailableTextureMem: () => 512 << 20, EvictManagedResources: () => S_OK,
    GetDirect3D: (x, self, pp) => { const d = o(self).d3d; o(d).ref++; x.abi.wr(pp, d); return S_OK; },
    GetDeviceCaps: (x, self, p) => { x.write(p, model(x).getDeviceCaps()); return S_OK; },
    GetDisplayMode: (x, self, sw, p) => { const q = o(self).params; x.w32(p, q.width); x.w32(p + 4, q.height); x.w32(p + 8, 60); x.w32(p + 12, q.backBufferFormat); return S_OK; },
    GetCreationParameters: (x, self, p) => { const c = o(self).created; c.forEach((v, i) => x.w32(p + 4 * i, v)); return S_OK; },
    SetCursorProperties: () => S_OK, SetCursorPosition: () => 0, ShowCursor: () => 0, SetDialogBoxMode: () => S_OK,
    SetGammaRamp: () => 0, GetGammaRamp: (x, self, sw, p) => { for (let i = 0; i < 256; i++) for (let c = 0; c < 3; c++) x.w16(p + c * 512 + i * 2, i * 257); return 0; },
    GetNumberOfSwapChains: () => 1,
    // ColorFill(surface, rect, D3DCOLOR): handed to the model when it has it; PRISM's has not yet, and the
    // fill is then skipped (.kkrieger clears its surfaces so before its textures are made).
    ColorFill: (x, self, surf, pRect, argb) => {
      const r = pRect ? [x.r32(pRect) | 0, x.r32(pRect + 4) | 0, x.r32(pRect + 8) | 0, x.r32(pRect + 12) | 0] : null;
      if (D(self).colorFill) D(self).colorFill(o(surf).h, r, argb >>> 0);
      return S_OK;
    },
    GetRasterStatus: (x, self, sw, p) => { x.w32(p, 0); x.w32(p + 4, 0); return S_OK; },
    Reset: (x, self, pp) => { const r = (k) => x.r32(pp + ppAt(x, k)), q = o(self).params; q.width = r(0) || q.width; q.height = r(1) || q.height;
      // ...the picture handed to the page at the new size too: Unity makes its device on its settings dialog, then resets it to the game's.
      if (x.backend.setVideoMode) x.backend.setVideoMode(q.width, q.height, false);
      D(self).reset({ ...q }); return S_OK; },
    // Present: a vsynced swap with one frame in flight, as gdi32's SwapBuffers (api.js).
    Present: (x, self) => {
      const now = x.lx.mono();
      if (lastPresent >= 0 && now < lastPresent + 1 / 60) return x.waitUntil(lastPresent + 1 / 60);
      if (x.backend.swapReady && !x.backend.swapReady()) return x.waitUntil(now + 0.002);
      lastPresent = now;
      D(self).present();
      if (x.backend.swap) x.backend.swap();
      return S_OK;
    },
    // The implicit swap chain: its methods are the device's (.kkrieger asks for it to present).
    GetSwapChain: (x, self, i, pp) => { x.abi.wr(pp, i ? 0 : (o(self).swap ??= make(x, 'IDirect3DSwapChain9', { devPtr: self }))); if (!i) o(o(self).swap).ref++; return i ? D3DERR_INVALIDCALL : S_OK; },
    GetNumberOfSwapChains: () => 1,
    GetBackBuffer: (x, self, sw, i, type, pp) => { const q = o(self).params; x.abi.wr(pp, byHandle(x, D(self), D(self).getBackBuffer(sw, i), 'IDirect3DSurface9', { devPtr: self, implicit: true, w: q.width, h2: q.height, format: q.backBufferFormat, usage: 1 })); return S_OK; },
    CreateTexture: (x, self, w, hh, levels, usage, fmt, pool, pp) => {
      let n = levels; if (!n) { n = 1; while ((w >> n) || (hh >> n)) n++; }
      x.abi.wr(pp, res(x, self, 'IDirect3DTexture9', D(self).createTexture(w, hh, levels, usage, fmt, pool), { w, h2: hh, levels: n, usage, format: fmt, pool })); return S_OK;
    },
    // A surface in system memory, to read a render target back into (GetRenderTargetData): PRISM's model
    // keeps it as a render target of its own, so StretchRect and the readback work on it.
    CreateOffscreenPlainSurface: (x, self, w, hh, fmt, pool, pp) => { x.abi.wr(pp, res(x, self, 'IDirect3DSurface9', D(self).createRenderTarget(w, hh, fmt, 0, 0, 1), { w, h2: hh, format: fmt, usage: 0, pool })); return S_OK; },
    // UpdateTexture(system-memory texture, default-pool texture): each level the program wrote (locked) in the
    // first, into the second. SDL 2's Direct3D 9 renderer streams its textures so (Chocolate Doom's frames).
    UpdateTexture: (x, self, src, dst) => {
      const s = o(src), t = o(dst); if (!s || !t) return D3DERR_INVALIDCALL;
      for (let l = 0; l < Math.min(s.levels, t.levels); l++) {
        const lv = s.lv && s.lv[l]; if (!lv || !(lv.mem || lv.kept)) continue;
        const { pitch, rows } = layoutOf(lv.format, lv.w, lv.h), b = lv.mem ? x.bytes(lv.mem, pitch * rows) : lv.kept;
        captured(x, t, l, -1, b); t.dev.textureWrite(t.h, l, null, b, pitch);
      }
      return S_OK;
    },
    GetRenderTargetData: (x, self, src, dst) => { D(self).stretchRect(o(src).h, null, o(dst).h, null, 0); return S_OK; },
    CreateVolumeTexture: (x, self, w, hh, d, levels, usage, fmt, pool, pp) => {
      let n = levels; if (!n) { n = 1; while ((w >> n) || (hh >> n) || (d >> n)) n++; }
      x.abi.wr(pp, res(x, self, 'IDirect3DVolumeTexture9', D(self).createVolumeTexture(w, hh, d, levels, usage, fmt), { w, h2: hh, d, levels: n, usage, format: fmt, pool })); return S_OK;
    },
    CreateCubeTexture: (x, self, edge, levels, usage, fmt, pool, pp) => {
      let n = levels; if (!n) { n = 1; while (edge >> n) n++; }
      x.abi.wr(pp, res(x, self, 'IDirect3DCubeTexture9', D(self).createCubeTexture(edge, levels, usage, fmt), { id: 0x10000 + texSeq, w: edge, h2: edge, levels: n, usage, format: fmt, pool })); return S_OK;
    },
    CreateVertexBuffer: (x, self, len, usage, fvf, pool, pp) => { x.abi.wr(pp, res(x, self, 'IDirect3DVertexBuffer9', D(self).createVertexBuffer(len, usage, fvf, pool), { length: len, usage, fvf, pool, format: 100 })); return S_OK; },
    CreateIndexBuffer: (x, self, len, usage, fmt, pool, pp) => { x.abi.wr(pp, res(x, self, 'IDirect3DIndexBuffer9', D(self).createIndexBuffer(len, usage, fmt, pool), { length: len, usage, pool, format: fmt })); return S_OK; },
    CreateRenderTarget: (x, self, w, hh, fmt, ms, q, lockable, pp) => { x.abi.wr(pp, res(x, self, 'IDirect3DSurface9', D(self).createRenderTarget(w, hh, fmt, ms, q, lockable), { w, h2: hh, format: fmt, usage: 1 })); return S_OK; },
    CreateDepthStencilSurface: (x, self, w, hh, fmt, ms, q, discard, pp) => { x.abi.wr(pp, res(x, self, 'IDirect3DSurface9', D(self).createDepthStencilSurface(w, hh, fmt, ms, q, discard), { w, h2: hh, format: fmt, usage: 2 })); return S_OK; },
    StretchRect: (x, self, src, pSr, dst, pDr, filter) => {
      const rect = (p) => (p ? [x.r32(p) | 0, x.r32(p + 4) | 0, x.r32(p + 8) | 0, x.r32(p + 12) | 0] : null);
      return D(self).stretchRect(h(src), rect(pSr), h(dst), rect(pDr), filter) || S_OK;
    },
    SetRenderTarget: (x, self, i, s) => { if (i === 0) o(self).rt0 = s && o(s) ? { w: o(s).w, h: o(s).h2 } : null; return D(self).setRenderTarget(i, h(s)) || S_OK; },
    GetRenderTarget: (x, self, i, pp) => { const hd = D(self).getRenderTarget(i), q = o(self).params; x.abi.wr(pp, byHandle(x, D(self), hd, 'IDirect3DSurface9', { devPtr: self, implicit: true, w: q.width, h2: q.height, format: q.backBufferFormat, usage: 1 })); return hd ? S_OK : 0x8876086c; },
    SetDepthStencilSurface: (x, self, s) => D(self).setDepthStencilSurface(h(s)) || S_OK,
    GetDepthStencilSurface: (x, self, pp) => { const hd = D(self).getDepthStencilSurface(), q = o(self).params; x.abi.wr(pp, byHandle(x, D(self), hd, 'IDirect3DSurface9', { devPtr: self, implicit: true, w: q.width, h2: q.height, format: q.autoDepthStencilFormat, usage: 2 })); return hd ? S_OK : 0x8876086c; },
    BeginScene: (x, self) => D(self).beginScene() || S_OK,
    EndScene: (x, self) => D(self).endScene() || S_OK,
    Clear: (x, self, count, pRects, flags, color, z, stencil) => {
      const rects = count && pRects ? Array.from({ length: count }, (_, i) => [0, 4, 8, 12].map((k) => x.r32(pRects + 16 * i + k) | 0)) : null;
      return D(self).clear(rects, flags, color >>> 0, z, stencil) || S_OK;
    },
    // The transforms, kept here for GetTransform and MultiplyTransform (identity until set). Multiply as
    // the documentation and wined3d's multiply_matrix have it: the new matrix is pMatrix x the state's.
    SetTransform: (x, self, st2, p) => { const m = floats(x, p, 16); (o(self).transforms ??= new Map()).set(st2, m); return D(self).setTransform(st2, m) || S_OK; },
    GetTransform: (x, self, st2, p) => { const m = o(self).transforms?.get(st2); x.write(p, new Uint8Array((m || IDENTITY).buffer.slice(0))); return S_OK; },
    MultiplyTransform: (x, self, st2, p) => {
      const a = floats(x, p, 16), b = o(self).transforms?.get(st2) || IDENTITY, m = new Float32Array(16);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) m[i * 4 + j] += a[i * 4 + k] * b[k * 4 + j];
      (o(self).transforms ??= new Map()).set(st2, m); return D(self).setTransform(st2, m) || S_OK;
    },
    // The fixed function's lights and material: D3DLIGHT9 (type; diffuse, specular, ambient; position,
    // direction; range, falloff, attenuation 0-2, theta, phi) and D3DMATERIAL9 (diffuse, ambient,
    // specular, emissive; power), kept here for the Gets and handed to the device model.
    SetLight: (x, self, i, p) => {
      if (!p) return D3DERR_INVALIDCALL;
      const f = floats(x, p + 4, 25), L = { type: x.r32(p), diffuse: f.slice(0, 4), specular: f.slice(4, 8), ambient: f.slice(8, 12),
        position: f.slice(12, 15), direction: f.slice(15, 18), range: f[18], falloff: f[19], attenuation: f.slice(20, 23), theta: f[23], phi: f[24] };
      const dev = o(self); (dev.lights || (dev.lights = new Map())).set(i, { bytes: x.bytes(p, 104).slice(), on: dev.lights.has(i) && dev.lights.get(i).on });
      return (D(self).setLight && D(self).setLight(i, L)) || S_OK;
    },
    GetLight: (x, self, i, p) => { const l = o(self).lights && o(self).lights.get(i); if (!l) return D3DERR_INVALIDCALL; x.write(p, l.bytes); return S_OK; },
    LightEnable: (x, self, i, on) => {
      const dev = o(self), lights = dev.lights || (dev.lights = new Map());
      if (!lights.has(i)) {                                             // a light never set: Direct3D's default, white, along +z
        const d = new Float32Array(26); d.set([1, 1, 1], 1); d[18] = 1; new Uint32Array(d.buffer)[0] = 3;
        lights.set(i, { bytes: new Uint8Array(d.buffer), on: false });
        if (D(self).setLight) D(self).setLight(i, { type: 3, diffuse: [1, 1, 1, 0], specular: [0, 0, 0, 0], ambient: [0, 0, 0, 0], position: [0, 0, 0],
          direction: [0, 0, 1], range: 0, falloff: 0, attenuation: [0, 0, 0], theta: 0, phi: 0 });
      }
      lights.get(i).on = !!on;
      return (D(self).lightEnable && D(self).lightEnable(i, !!on)) || S_OK;
    },
    GetLightEnable: (x, self, i, p) => { const l = o(self).lights && o(self).lights.get(i); if (!l) return D3DERR_INVALIDCALL; x.w32(p, l.on ? 128 : 0); return S_OK; },
    SetMaterial: (x, self, p) => {
      if (!p) return D3DERR_INVALIDCALL;
      const f = floats(x, p, 17);
      o(self).material = x.bytes(p, 68).slice();
      return (D(self).setMaterial && D(self).setMaterial({ diffuse: f.slice(0, 4), ambient: f.slice(4, 8), specular: f.slice(8, 12), emissive: f.slice(12, 16), power: f[16] })) || S_OK;
    },
    GetMaterial: (x, self, p) => { x.write(p, o(self).material || new Uint8Array(68)); return S_OK; },
    // A viewport beyond the render target is refused, the one SetRenderTarget set kept (D3DERR_INVALIDCALL,
    // as Wine's d3d8 and d3d9 answer): GameMaker 8 sets its 640x480 port while drawing into a 320x240
    // surface, and the room was drawn twice its size, its corner in the middle.
    SetViewport: (x, self, p) => {
      const v = { x: x.r32(p), y: x.r32(p + 4), width: x.r32(p + 8), height: x.r32(p + 12), minZ: x.f32(p + 16), maxZ: x.f32(p + 20) };
      const rt = o(self).rt0 || { w: o(self).params.width, h: o(self).params.height };
      if (v.x + v.width > rt.w || v.y + v.height > rt.h) return D3DERR_INVALIDCALL;
      return D(self).setViewport(v) || S_OK;
    },
    GetViewport: (x, self, p) => { const v = D(self).getViewport ? D(self).getViewport() : null, q = o(self).params;
      const r = v || { x: 0, y: 0, width: q.width, height: q.height, minZ: 0, maxZ: 1 };
      [r.x, r.y, r.width, r.height].forEach((v2, i) => x.w32(p + 4 * i, v2)); const f = new DataView(new ArrayBuffer(8)); f.setFloat32(0, r.minZ, true); f.setFloat32(4, r.maxZ, true);
      x.w32(p + 16, f.getUint32(0, true)); x.w32(p + 20, f.getUint32(4, true)); return S_OK; },
    SetRenderState: (x, self, s, v) => D(self).setRenderState(s, v >>> 0) || S_OK,
    GetRenderState: (x, self, s, p) => { x.w32(p, D(self).getRenderState ? D(self).getRenderState(s) : 0); return S_OK; },
    SetTexture: (x, self, stage, t) => D(self).setTexture(stage, h(t)) || S_OK,
    SetTextureStageState: (x, self, s, t, v) => D(self).setTextureStageState(s, t, v >>> 0) || S_OK,
    SetSamplerState: (x, self, s, t, v) => D(self).setSamplerState(s, t, v >>> 0) || S_OK,
    ValidateDevice: (x, self, p) => { x.w32(p, 1); return S_OK; },
    SetScissorRect: (x, self, p) => D(self).setScissorRect(x.r32(p) | 0, x.r32(p + 4) | 0, x.r32(p + 8) | 0, x.r32(p + 12) | 0) || S_OK,
    SetSoftwareVertexProcessing: () => S_OK, GetSoftwareVertexProcessing: () => 0,
    DrawPrimitive: (x, self, type, start, n) => D(self).drawPrimitive(type, start, n) || S_OK,
    DrawIndexedPrimitive: (x, self, ...a) => D(self).drawIndexedPrimitive(...a) || S_OK,
    DrawPrimitiveUP: (x, self, type, n, p, stride) => { const [v, st] = packed(x, self, p, VERTS[type](n), stride); return D(self).drawPrimitiveUP(type, n, v, st) || S_OK; },
    DrawIndexedPrimitiveUP: (x, self, type, minIndex, numVerts, n, pIdx, ifmt, pV, stride) => {
      const [v, st] = packed(x, self, pV, minIndex + numVerts, stride);
      return D(self).drawIndexedPrimitiveUP(type, minIndex, numVerts, n, x.bytes(pIdx, VERTS[type](n) * (ifmt === 102 ? 4 : 2)), ifmt, v, st) || S_OK;
    },
    // D3DVERTEXELEMENT9s to D3DDECL_END (stream 0xFF).
    CreateVertexDeclaration: (x, self, p, pp) => {
      const els = []; let n = 0;
      for (; n < 64 && x.r16(p + 8 * n) !== 0xff; n++) {
        const e = p + 8 * n;
        els.push({ stream: x.r16(e), offset: x.r16(e + 2), type: x.r8(e + 4), method: x.r8(e + 5), usage: x.r8(e + 6), usageIndex: x.r8(e + 7) });
      }
      x.abi.wr(pp, res(x, self, 'IDirect3DVertexDeclaration9', D(self).createVertexDeclaration(els), { bytes: x.bytes(p, 8 * (n + 1)) })); return S_OK;
    },
    SetVertexDeclaration: (x, self, d) => { o(self).fvf = 0; return D(self).setVertexDeclaration(h(d)) || S_OK; },
    SetFVF: (x, self, fvf) => { o(self).fvf = fvf; return D(self).setFVF(fvf) || S_OK; },
    CreateVertexShader: (x, self, p, pp) => { const t = shaderTokens(x, p); x.abi.wr(pp, res(x, self, 'IDirect3DVertexShader9', D(self).createVertexShader(t), { tokens: t })); return S_OK; },
    CreatePixelShader: (x, self, p, pp) => { const t = shaderTokens(x, p); x.abi.wr(pp, res(x, self, 'IDirect3DPixelShader9', D(self).createPixelShader(t), { tokens: t })); return S_OK; },
    SetVertexShader: (x, self, s) => D(self).setVertexShader(h(s)) || S_OK,
    SetPixelShader: (x, self, s) => D(self).setPixelShader(h(s)) || S_OK,
    SetVertexShaderConstantF: (x, self, start, p, n) => D(self).setVertexShaderConstantF(start, floats(x, p, 4 * n)) || S_OK,
    SetVertexShaderConstantI: (x, self, start, p, n) => D(self).setVertexShaderConstantI(start, new Int32Array(u32s(x, p, 4 * n).buffer)) || S_OK,
    SetVertexShaderConstantB: (x, self, start, p, n) => D(self).setVertexShaderConstantB(start, u32s(x, p, n)) || S_OK,
    SetPixelShaderConstantF: (x, self, start, p, n) => D(self).setPixelShaderConstantF(start, floats(x, p, 4 * n)) || S_OK,
    SetPixelShaderConstantI: (x, self, start, p, n) => D(self).setPixelShaderConstantI(start, new Int32Array(u32s(x, p, 4 * n).buffer)) || S_OK,
    SetPixelShaderConstantB: (x, self, start, p, n) => D(self).setPixelShaderConstantB(start, u32s(x, p, n)) || S_OK,
    SetStreamSource: (x, self, n, b, off, stride) => D(self).setStreamSource(n, h(b), off, stride) || S_OK,
    SetStreamSourceFreq: () => S_OK,
    SetIndices: (x, self, b) => D(self).setIndices(h(b)) || S_OK,
    // Queries: an event is done as soon as it is asked; others are not here.
    CreateQuery: (x, self, type, pp) => { if (type !== 8) return D3DERR_NOTAVAILABLE; if (pp) x.abi.wr(pp, make(x, 'IDirect3DQuery9', { type, devPtr: self })); return S_OK; },
  };

  // ---- D3DX ---------------------------------------------------------------------------------------
  const blobObj = (x, u8) => { const d = galloc(x, u8.length); x.write(d, u8); return make(x, 'ID3DXBuffer', { ptr: d, size: u8.length }); };
  const xbuffer = { GetBufferPointer: (x, self) => o(self).ptr, GetBufferSize: (x, self) => o(self).size };
  /*
   * ID3DXMatrixStack (D3DXCreateMatrixStack), as Wine's d3dx9_36/math.c: the matrices in guest memory,
   * GetTop a pointer to the top one. An operation multiplies the top on the right ("MultMatrix": top x M),
   * its Local form on the left (M x top) -- D3DX's row vectors, so Local applies M first. Atrium (2008)
   * builds its scene's transforms with one.
   */
  const math = d3dxMath();
  const stackTop = (s) => s.mem + 64 * s.depth;
  // The operation's matrix made in JavaScript and multiplied with the top, read once and written once (Atrium makes
  // thousands a frame; through a matrix in guest memory and D3DXMatrixMultiply, they cost a third of its time).
  const stackOp = (make) => (local) => (x, self, ...a) => {
    const s = o(self), t = stackTop(s), m = make(x, ...a), top = math.read(x, t);
    math.write(x, t, local ? math.mul(m, top) : math.mul(top, m));
    return S_OK;
  };
  const rotAxis = stackOp(math.D3DXMatrixRotationAxis.pure);
  const rotYPR = stackOp(math.D3DXMatrixRotationYawPitchRoll.pure);
  const scale = stackOp(math.D3DXMatrixScaling.pure);
  const translate = stackOp(math.D3DXMatrixTranslation.pure);
  const mult = stackOp((x, pm) => math.read(x, pm));
  const matrixStack = {
    Push: (x, self) => {
      const s = o(self);
      if (s.depth + 1 >= s.cap) { const mem = galloc(x, 128 * s.cap); x.write(mem, x.bytes(s.mem, 64 * s.cap)); s.mem = mem; s.cap *= 2; }
      x.write(stackTop(s) + 64, x.bytes(stackTop(s), 64)); s.depth++; return S_OK;
    },
    Pop: (x, self) => { const s = o(self); if (s.depth) s.depth--; return S_OK; },
    LoadIdentity: (x, self) => (math.D3DXMatrixIdentity[1](x, stackTop(o(self))), S_OK),
    LoadMatrix: (x, self, pm) => { if (!pm) return D3DERR_INVALIDCALL; x.write(stackTop(o(self)), x.bytes(pm, 64)); return S_OK; },
    MultMatrix: mult(false), MultMatrixLocal: mult(true),
    RotateAxis: rotAxis(false), RotateAxisLocal: rotAxis(true),
    RotateYawPitchRoll: rotYPR(false), RotateYawPitchRollLocal: rotYPR(true),
    Scale: scale(false), ScaleLocal: scale(true), Translate: translate(false), TranslateLocal: translate(true),
    GetTop: (x, self) => stackTop(o(self)),
  };
  const createMatrixStack = (x, flags, pp) => {
    if (!pp) return D3DERR_INVALIDCALL;
    const cap = 32, mem = galloc(x, 64 * cap), tmp = galloc(x, 64);
    math.D3DXMatrixIdentity[1](x, mem);
    x.abi.wr(pp, make(x, 'ID3DXMatrixStack', { mem, tmp, cap, depth: 0 }));
    return S_OK;
  };
  const CLASS = { 0: 0, 1: 0, 2: 2, 3: 3 };
  const ctab = {
    GetBufferPointer: (x, self) => o(self).ptr, GetBufferSize: (x, self) => o(self).size,
    GetDesc: (x, self, p) => { x.w32(p, 0); x.w32(p + 4, o(self).version); x.w32(p + 8, o(self).consts.length); return S_OK; },
    GetConstantByName: (x, self, hc, name) => { const s = x.str(name), i = o(self).consts.findIndex((c) => c.name === s); return i < 0 ? 0 : i + 1; },
    GetConstant: (x, self, hc, i) => (i < o(self).consts.length ? i + 1 : 0),
    GetConstantElement: (x, self, hc, i) => hc,
    GetSamplerIndex: (x, self, hc) => o(self).consts[hc - 1]?.regIndex ?? -1,
    // D3DXCONSTANT_DESC: Name, RegisterSet, RegisterIndex, RegisterCount, Class, Type, Rows, Columns, Elements, StructMembers, Bytes, DefaultValue.
    GetConstantDesc: (x, self, hc, p, pCount) => {
      const c = o(self).consts[hc - 1]; if (!c) return D3DERR_INVALIDCALL;
      if (p) { x.write(p, new Uint8Array(48)); x.w32(p + 4, c.regSet); x.w32(p + 8, c.regIndex); x.w32(p + 12, c.regCount); x.w32(p + 16, c.rows > 1 ? 3 : c.columns > 1 ? 1 : 0);
        x.w32(p + 20, c.type ?? 3); x.w32(p + 24, c.rows || 1); x.w32(p + 28, c.columns || 1); x.w32(p + 32, 1); x.w32(p + 40, 4 * (c.rows || 1) * (c.columns || 1)); }
      if (pCount) x.w32(pCount, 1); return S_OK;
    },
    SetDefaults: () => S_OK,
  };
  // A constant's registers set on the device the table's shader runs on: four floats a register; a
  // matrix as fxc packs it by default (column-major: register i holds column i).
  const setRegs = (x, self, dev, hc, f4) => {
    const t = o(self), c = t.consts[hc - 1]; if (!c) return D3DERR_INVALIDCALL;
    const d = D(dev), n = Math.min(c.regCount, f4.length / 4), data = f4.subarray(0, 4 * n);
    if (c.regSet === 2) (t.ps ? d.setPixelShaderConstantF : d.setVertexShaderConstantF).call(d, c.regIndex, data);
    else if (c.regSet === 1) (t.ps ? d.setPixelShaderConstantI : d.setVertexShaderConstantI).call(d, c.regIndex, Int32Array.from(data));
    else if (c.regSet === 0) (t.ps ? d.setPixelShaderConstantB : d.setVertexShaderConstantB).call(d, c.regIndex, Uint32Array.from(data.filter((v, i) => i % 4 === 0)));
    return S_OK;
  };
  const vec4 = (vals) => { const f = new Float32Array(Math.ceil(vals.length / 4) * 4); f.set(vals); return f; };
  const matRegs = (m, transpose) => { const f = new Float32Array(16); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) f[r * 4 + c] = transpose ? m[c * 4 + r] : m[r * 4 + c]; return f; };
  Object.assign(ctab, {
    SetFloat: (x, self, dev, hc, v) => setRegs(x, self, dev, hc, vec4([v])),
    SetInt: (x, self, dev, hc, v) => setRegs(x, self, dev, hc, vec4([v | 0])),
    SetBool: (x, self, dev, hc, v) => setRegs(x, self, dev, hc, vec4([v ? 1 : 0])),
    SetVector: (x, self, dev, hc, p) => setRegs(x, self, dev, hc, floats(x, p, 4)),
    SetValue: (x, self, dev, hc, p, n) => setRegs(x, self, dev, hc, vec4(floats(x, p, n >>> 2))),
    SetFloatArray: (x, self, dev, hc, p, n) => setRegs(x, self, dev, hc, Float32Array.from({ length: 4 * n }, (_, i) => (i % 4 ? 0 : x.f32(p + i)))),
    SetVectorArray: (x, self, dev, hc, p, n) => setRegs(x, self, dev, hc, floats(x, p, 4 * n)),
    SetMatrix: (x, self, dev, hc, p) => setRegs(x, self, dev, hc, matRegs(floats(x, p, 16), true)),
    SetMatrixTranspose: (x, self, dev, hc, p) => setRegs(x, self, dev, hc, matRegs(floats(x, p, 16), false)),
  });
  const d3dxCompile = (x, src, srcLen, pDefines, pInclude, pEntry, pProfile, flags, ppShader, ppErrors, ppTable) => {
    let defs = '';
    for (let d = pDefines; d && x.r32(d); d += 8) defs += `#define ${x.str(x.r32(d))} ${x.str(x.r32(d + 4))}\n`;
    const profile = x.str(pProfile), entry = x.str(pEntry), blob = hlslBlob(profile, entry, defs + x.strN(src, srcLen));
    const bytes = new Uint8Array(blob.buffer), buf = blobObj(x, bytes);
    x.abi.wr(ppShader, buf);
    if (ppErrors) x.abi.wr(ppErrors, 0);
    if (ppTable) {
      const m = model(x), consts = m.hlslConstants ? m.hlslConstants(blob) : [];
      x.abi.wr(ppTable, make(x, 'ID3DXConstantTable', { consts, ps: profile.startsWith('ps'), version: blob[0], ptr: o(buf).ptr, size: bytes.length }));
    }
    return S_OK;
  };
  // ID3DXMesh (d3dx9mesh.h; Wine's d3dx9_36/mesh.c as the oracle): a vertex buffer, an index buffer (16-bit
  // unless D3DXMESH_32BIT) and an attribute a face, all on the device. DrawSubset draws each run of faces
  // with that attribute as an indexed triangle list. Wine sets the vertex declaration made from the FVF;
  // here the FVF itself, which declares the same vertex to PRISM's device.
  const meshFVF = (x, faces, verts, options, fvf, devPtr) => {
    const stride = fvfSize(fvf), i32 = options & 1, d = D(devPtr), ilen = faces * 3 * (i32 ? 4 : 2);
    const vb = res(x, devPtr, 'IDirect3DVertexBuffer9', d.createVertexBuffer(verts * stride, 0, fvf, 1), { length: verts * stride, usage: 0, fvf, pool: 1, format: 100 });
    const ib = res(x, devPtr, 'IDirect3DIndexBuffer9', d.createIndexBuffer(ilen, 0, i32 ? 102 : 101, 1), { length: ilen, usage: 0, pool: 1, format: i32 ? 102 : 101 });
    const attr = galloc(x, faces * 4); x.write(attr, new Uint8Array(faces * 4));
    o(devPtr).ref++;
    return make(x, 'ID3DXMesh', { devPtr, faces, verts, options, fvf, stride, vb, ib, attr });
  };
  const ref = (x, p, pp) => { o(p).ref++; x.abi.wr(pp, p); return S_OK; };
  const mesh = {
    DrawSubset: (x, self, id) => {
      const m = o(self), d = D(m.devPtr);
      d.setFVF(m.fvf); o(m.devPtr).fvf = m.fvf; d.setStreamSource(0, h(m.vb), 0, m.stride); d.setIndices(h(m.ib));
      for (let f = 0; f < m.faces;) {
        if (x.r32(m.attr + 4 * f) !== id) { f++; continue; }
        let e = f + 1;
        while (e < m.faces && x.r32(m.attr + 4 * e) === id) e++;
        d.drawIndexedPrimitive(4, 0, 0, m.verts, 3 * f, e - f);
        f = e;
      }
      return S_OK;
    },
    GetNumFaces: (x, self) => o(self).faces, GetNumVertices: (x, self) => o(self).verts, GetFVF: (x, self) => o(self).fvf,
    GetNumBytesPerVertex: (x, self) => o(self).stride, GetOptions: (x, self) => o(self).options,
    GetDevice: resource.GetDevice,
    GetVertexBuffer: (x, self, pp) => ref(x, o(self).vb, pp), GetIndexBuffer: (x, self, pp) => ref(x, o(self).ib, pp),
    LockVertexBuffer: (x, self, flags, pp) => buffer.Lock(x, o(self).vb, 0, 0, pp, flags), UnlockVertexBuffer: (x, self) => buffer.Unlock(x, o(self).vb),
    LockIndexBuffer: (x, self, flags, pp) => buffer.Lock(x, o(self).ib, 0, 0, pp, flags), UnlockIndexBuffer: (x, self) => buffer.Unlock(x, o(self).ib),
    LockAttributeBuffer: (x, self, flags, pp) => { x.abi.wr(pp, o(self).attr); return S_OK; }, UnlockAttributeBuffer: () => S_OK,
    GetAttributeTable: (x, self, p, pN) => { if (pN) x.w32(pN, 0); return S_OK; },          // none until Optimize makes one
    // ConvertAdjacencyToPointReps as Wine's: each vertex represented by the lowest index its shared edges
    // carry over, propagated across the faces forwards, then backwards.
    ConvertAdjacencyToPointReps: (x, self, pAdj, pReps) => {
      if (!pAdj || !pReps) return D3DERR_INVALIDCALL;
      const m = o(self), reps = pointReps(x, self, u32s(x, pAdj, 3 * m.faces));
      if (!reps) return D3DERR_INVALIDCALL;
      x.write(pReps, new Uint8Array(reps.buffer)); return S_OK;
    },
    // GenerateAdjacency as Wine's d3dx9_mesh_GenerateAdjacency: the vertices sorted by x + y + z to find
    // the ones within epsilon of each other; two faces are adjacent across an edge whose ends are the
    // same vertices or coincide, each edge taking the first such face.
    GenerateAdjacency: (x, self, eps, pAdj) => {
      if (!pAdj) return D3DERR_INVALIDCALL;
      const m = o(self), S = m.stride / 4, nf = m.faces, nv = m.verts, pl = x.win.heapAlloc(4), F = Math.fround;
      mesh.LockVertexBuffer(x, self, 0, pl); const vf = new Float32Array(x.bytes(x.r32(pl), nv * m.stride).slice().buffer);
      mesh.LockIndexBuffer(x, self, 0, pl); const ia = x.r32(pl);
      const idx = Uint32Array.from({ length: 3 * nf }, (_, i) => (m.options & 1 ? x.r32(ia + 4 * i) : x.r16(ia + 2 * i)));
      const key = Float32Array.from({ length: nv }, (_, v) => F(F(vf[v * S] + vf[v * S + 1]) + vf[v * S + 2]));
      const first = new Int32Array(nv).fill(-1), shared = new Int32Array(3 * nf), adj = new Int32Array(3 * nf).fill(-1);
      for (let i = 0; i < 3 * nf; i++) { shared[i] = first[idx[i]]; first[idx[i]] = i; }
      const order = Array.from({ length: nv }, (_, i) => i).sort((a, c) => key[a] - key[c]), eps2 = F(eps * eps);
      const d2 = (a, c) => { let s2 = 0; for (let k = 0; k < 3; k++) { const d = F(vf[a * S + k] - vf[c * S + k]); s2 = F(s2 + F(d * d)); } return s2; };
      for (let i = 0; i < nv; i++) {
        const va = order[i];
        for (let sa = first[va]; sa !== -1; sa = first[va]) {
          let j = i, sb = shared[sa], vb = va;
          for (;;) {
            for (; sb !== -1; sb = shared[sb]) {
              const ba = sa - (sa % 3), bb = sb - (sb % 3);
              let adjacent = false;
              for (let k = 0; k < 3; k++) if (adj[bb + k] === ba / 3) { adjacent = true; break; }
              if (adjacent) continue;
              for (let k = 1; k <= 2; k++) {
                const a2 = ba + (sa + k) % 3, b2 = bb + (sb + 3 - k) % 3;
                adjacent = idx[a2] === idx[b2];
                if (!adjacent && eps >= 0) { const l = d2(idx[a2], idx[b2]); adjacent = eps === 0 ? l === 0 : l < eps2; }
                if (adjacent) {
                  const aa = ba + 2 - (a2 + sa + 1) % 3, ab = bb + 2 - (b2 + sb + 1) % 3;
                  if (adj[aa] === -1 && adj[ab] === -1) { adj[aa] = bb / 3; adj[ab] = ba / 3; break; }
                }
              }
            }
            while (++j < nv) {
              vb = order[j];
              if (key[vb] - key[va] > eps * 3) { j = nv; break; }
              if ([0, 1, 2].every((k) => Math.abs(vf[va * S + k] - vf[vb * S + k]) <= eps)) break;
            }
            if (j >= nv) break;
            sb = first[vb];
          }
          first[va] = shared[first[va]];
        }
      }
      x.write(pAdj, new Uint8Array(adj.buffer)); return S_OK;
    },
    // A copy with another FVF, index size or device, as Wine's CloneMesh: what both vertices have is
    // copied (a texture coordinate set as far as the shorter), the rest starts at zero; indices widened or
    // narrowed, attributes kept.
    CloneMeshFVF: (x, self, options, fvf, dev, pp) => {
      const m = o(self), c = meshFVF(x, m.faces, m.verts, options, fvf, dev || m.devPtr), n = o(c), pl = x.win.heapAlloc(4);
      const from = fvfParts(m.fvf), to = fvfParts(fvf);
      mesh.LockVertexBuffer(x, self, 0, pl); const src = x.bytes(x.r32(pl), m.verts * m.stride);
      const dst = new Uint8Array(m.verts * n.stride);
      for (const [name, size, off] of to) {
        const f = from.find((e) => e[0] === name); if (!f) continue;
        for (let v = 0; v < m.verts; v++) dst.set(src.subarray(v * m.stride + f[2], v * m.stride + f[2] + Math.min(size, f[1])), v * n.stride + off);
      }
      mesh.LockVertexBuffer(x, c, 0, pl); x.write(x.r32(pl), dst); mesh.UnlockVertexBuffer(x, c);
      const k = 3 * m.faces, w1 = m.options & 1 ? 4 : 2, w2 = options & 1 ? 4 : 2;
      mesh.LockIndexBuffer(x, self, 0, pl); const ia = x.r32(pl);
      const idx = Array.from({ length: k }, (_, i) => (w1 === 4 ? x.r32(ia + 4 * i) : x.r16(ia + 2 * i)));
      mesh.LockIndexBuffer(x, c, 0, pl); const ib = x.r32(pl);
      idx.forEach((v, i) => (w2 === 4 ? x.w32(ib + 4 * i, v) : x.w16(ib + 2 * i, v))); mesh.UnlockIndexBuffer(x, c);
      x.write(n.attr, x.bytes(m.attr, 4 * m.faces));
      x.abi.wr(pp, c); return S_OK;
    },
  };
  const meshIndices = (x, self) => {
    const m = o(self), pl = x.win.heapAlloc(4); mesh.LockIndexBuffer(x, self, 0, pl); const ia = x.r32(pl);
    return Uint32Array.from({ length: 3 * m.faces }, (_, i) => (m.options & 1 ? x.r32(ia + 4 * i) : x.r16(ia + 2 * i)));
  };
  const pointReps = (x, self, adj) => {
    const m = o(self), idx = meshIndices(x, self), nw = idx.slice(), reps = Uint32Array.from({ length: m.verts }, (_, i) => i);
    const face = (f) => {
      for (let e = 0; e < 3; e++) {
        const g = adj[3 * f + e]; if (g === 0xffffffff) continue;
        if (g >= m.faces) return false;
        let oe = 0; while (oe < 3 && adj[3 * g + oe] !== f) oe++;
        for (let i = 0; i < 2; i++) {
          const from = 3 * f + (e + 1 - i) % 3, to = 3 * g + (oe + i) % 3;
          if (nw[to] > nw[from]) { nw[to] = nw[from]; reps[idx[to]] = nw[from]; }
        }
      }
      return true;
    };
    for (let f = 0; f < m.faces; f++) if (!face(f)) return null;
    for (let f = m.faces - 1; f >= 0; f--) if (!face(f)) return null;
    return reps;
  };
  // D3DXComputeNormals as Wine's (D3DXComputeTangentFrameEx computing normals in place): each face's
  // normal, weighted by its angle at each corner, summed on the corner's point representative, normalized
  // there and copied to the vertices it represents.
  const computeNormals = (x, self, pAdj) => {
    const m = o(self); if (!m || m.iface !== 'ID3DXMesh') return D3DERR_INVALIDCALL;
    const parts = fvfParts(m.fvf), pos = parts.find((e) => /^pos/.test(e[0])), nrm = parts.find((e) => e[0] === 'normal');
    if (!pos || !nrm) return D3DERR_INVALIDCALL;
    const reps = pAdj ? pointReps(x, self, u32s(x, pAdj, 3 * m.faces)) : Uint32Array.from({ length: m.verts }, (_, i) => i);
    if (!reps) return D3DERR_INVALIDCALL;
    const idx = meshIndices(x, self), S = m.stride / 4, F = Math.fround, pl = x.win.heapAlloc(4);
    mesh.LockVertexBuffer(x, self, 0, pl); const at = x.r32(pl), vf = new Float32Array(x.bytes(at, m.verts * m.stride).slice().buffer);
    const P = (v) => [0, 1, 2].map((k) => vf[v * S + pos[2] / 4 + k]), N = (v) => v * S + nrm[2] / 4;
    const sub = (a, b) => a.map((c, k) => F(c - b[k])), len = (a) => F(Math.hypot(...a)), dot = (a, b) => F(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
    for (let v = 0; v < m.verts; v++) vf.set([0, 0, 0], N(v));
    const angle = (a, b) => { const d = F(len(a) * len(b)); return d ? F(Math.acos(F(dot(a, b) / d))) : 0; };
    for (let f = 0; f < m.faces; f++) {
      const c = [idx[3 * f], idx[3 * f + 1], idx[3 * f + 2]], [v0, v1, v2] = c.map(P);
      const a = sub(v0, v1), b = sub(v0, v2), cr = [F(a[1] * b[2] - a[2] * b[1]), F(a[2] * b[0] - a[0] * b[2]), F(a[0] * b[1] - a[1] * b[0])];
      const w = [angle(a, b), angle(sub(v1, v0), sub(v1, v2)), angle(sub(v2, v0), sub(v2, v1))], l = len(cr), fn = l ? cr.map((q) => F(q / l)) : [0, 0, 0];
      for (let j = 0; j < 3; j++) { const r = N(reps[c[j]]); for (let k = 0; k < 3; k++) vf[r + k] = F(vf[r + k] + F(fn[k] * w[j])); }
    }
    for (let v = 0; v < m.verts; v++) {
      const r = reps[v];
      if (r === v) { const n = Array.from(vf.subarray(N(v), N(v) + 3)), l = len(n); if (l) vf.set(n.map((q) => F(q / l)), N(v)); }
      else vf.set(vf.subarray(N(r), N(r) + 3), N(v));
    }
    x.write(at, new Uint8Array(vf.buffer)); mesh.UnlockVertexBuffer(x, self); return S_OK;
  };
  // ID3DXTextureShader (d3dx9shader.h): a compiled tx_1_0 function, for D3DXFillTextureTX to evaluate at
  // each texel of each level of a texture — its centre as POSITION, the texel's size as PSIZE, as
  // D3DXFillTexture's function is called. The evaluation is the device model's (PRISM's d3d9.js draws it
  // on the GPU, HLSL's tx-only noise() included); Wine leaves D3DXFillTextureTX a stub.
  const textureShader = {
    GetFunction: (x, self, pp) => { x.abi.wr(pp, blobObj(x, new Uint8Array(o(self).tokens.buffer))); return S_OK; },
    SetDefaults: () => S_OK,
  };
  const createTextureShader = (x, pFn, pp) => {
    if (!pFn || !pp) return D3DERR_INVALIDCALL;
    x.abi.wr(pp, make(x, 'ID3DXTextureShader', { tokens: shaderTokens(x, pFn) })); return S_OK;
  };
  const fillTextureTX = (x, pTex, pTs) => {
    const t = o(pTex), ts = o(pTs); if (!t || !ts) return D3DERR_INVALIDCALL;
    return t.dev.fillTextureTX(t.h, ts.tokens) || S_OK;
  };
  // ID3DXSkinInfo (Wine's d3dx9_36/skin.c): each bone's influences (vertices and weights), its name and
  // offset matrix, kept here; UpdateSkinnedMesh writes each vertex as the weighted sum of its position
  // and normal transformed by its bones' matrices (the normal by the inverse transposes when given), the
  // rest of the vertex copied — the offset matrices are the program's to fold into those it passes.
  const skin = {
    SetBoneInfluence: (x, self, bone, n, pV, pW) => {
      const sk = o(self); if (bone >= sk.bones.length) return D3DERR_INVALIDCALL;
      sk.bones[bone].v = u32s(x, pV, n); sk.bones[bone].w = floats(x, pW, n); return S_OK;
    },
    GetNumBoneInfluences: (x, self, bone) => o(self).bones[bone]?.v.length ?? 0,
    GetBoneInfluence: (x, self, bone, pV, pW) => {
      const b = o(self).bones[bone]; if (!b) return D3DERR_INVALIDCALL;
      b.v.forEach((v, i) => { x.w32(pV + 4 * i, v); x.write(pW + 4 * i, new Uint8Array(Float32Array.of(b.w[i]).buffer)); }); return S_OK;
    },
    GetNumBones: (x, self) => o(self).bones.length,
    SetBoneName: (x, self, bone, p) => { const b = o(self).bones[bone]; if (!b) return D3DERR_INVALIDCALL; const t = x.str(p); b.name = galloc(x, t.length + 1); x.write(b.name, new TextEncoder().encode(t + '\0')); return S_OK; },
    GetBoneName: (x, self, bone) => o(self).bones[bone]?.name ?? 0,
    SetBoneOffsetMatrix: (x, self, bone, p) => { const b = o(self).bones[bone]; if (!b) return D3DERR_INVALIDCALL; x.write(b.offset, x.bytes(p, 64)); return S_OK; },
    GetBoneOffsetMatrix: (x, self, bone) => o(self).bones[bone]?.offset ?? 0,
    SetFVF: (x, self, fvf) => { o(self).fvf = fvf; return S_OK; }, GetFVF: (x, self) => o(self).fvf,
    UpdateSkinnedMesh: (x, self, pM, pInvT, pSrc, pDst) => {
      const sk = o(self), S = fvfSize(sk.fvf), parts = fvfParts(sk.fvf), n = sk.verts;
      const src = new Float32Array(x.bytes(pSrc, n * S).slice().buffer), dst = new Uint8Array(src.buffer.slice(0)), df = new Float32Array(dst.buffer);
      const pos = parts.find((e) => e[0] === 'pos2'), nrm = parts.find((e) => e[0] === 'normal');
      for (const e of [pos, nrm]) if (e) for (let v = 0; v < n; v++) df.fill(0, (v * S + e[2]) / 4, (v * S + e[2]) / 4 + 3);
      sk.bones.forEach((b, i) => {
        const m = floats(x, pM + 64 * i, 16), mi = pInvT ? floats(x, pInvT + 64 * i, 16) : m;
        b.v.forEach((v, j) => {
          const w = b.w[j];
          if (pos) { const k = (v * S + pos[2]) / 4, [a, c, d] = src.subarray(k, k + 3), h = a * m[3] + c * m[7] + d * m[11] + m[15];
            for (let q = 0; q < 3; q++) df[k + q] += w * (a * m[q] + c * m[4 + q] + d * m[8 + q] + m[12 + q]) / h; }
          if (nrm) { const k = (v * S + nrm[2]) / 4, [a, c, d] = src.subarray(k, k + 3);
            for (let q = 0; q < 3; q++) df[k + q] += w * (a * mi[q] + c * mi[4 + q] + d * mi[8 + q]); }
        });
      });
      x.write(pDst, dst); return S_OK;
    },
  };
  const createSkinInfoFVF = (x, verts, fvf, nBones, pp) => {
    if (!pp) return D3DERR_INVALIDCALL;
    const offsets = galloc(x, 64 * Math.max(1, nBones)), id = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const bones = Array.from({ length: nBones }, (_, i) => { x.write(offsets + 64 * i, new Uint8Array(id.buffer)); return { v: new Uint32Array(0), w: new Float32Array(0), name: 0, offset: offsets + 64 * i }; });
    x.abi.wr(pp, make(x, 'ID3DXSkinInfo', { verts, fvf, bones })); return S_OK;
  };
  // D3DXCreatePolygon as Wine's: the centre and `sides` corners on a circle in z = 0, the first at +y, each
  // side `length` long, normals +z; face i is (0, i+1, i+2), the last closing on corner 1. Its adjacency:
  // the faces before and after across the spokes, none across the rim.
  const createPolygon = (x, devPtr, length, sides, ppMesh, ppAdj) => {
    if (!devPtr || length < 0 || sides < 3 || !ppMesh) return D3DERR_INVALIDCALL;
    const m = meshFVF(x, sides, sides + 1, 0x10 /* D3DXMESH_MANAGED */, 0x12 /* XYZ | NORMAL */, devPtr), ob = o(m);
    const v = new Float32Array(6 * (sides + 1)), scale = 0.5 * length / Math.sin(Math.PI / sides);
    let angle = Math.PI / 2;
    v[5] = 1;
    for (let i = 1; i <= sides; i++, angle += 2 * Math.PI / sides) v.set([Math.cos(angle) * scale, Math.sin(angle) * scale, 0, 0, 0, 1], 6 * i);
    const idx = new Uint16Array(3 * sides);
    for (let i = 0; i < sides; i++) idx.set([0, i + 1, i + 2], 3 * i);
    idx[3 * sides - 1] = 1;
    const pp = x.win.heapAlloc(4);
    mesh.LockVertexBuffer(x, m, 0, pp); x.write(x.r32(pp), new Uint8Array(v.buffer)); mesh.UnlockVertexBuffer(x, m);
    mesh.LockIndexBuffer(x, m, 0, pp); x.write(x.r32(pp), new Uint8Array(idx.buffer)); mesh.UnlockIndexBuffer(x, m);
    if (ppAdj) {
      const adj = new Uint32Array(3 * sides);
      for (let i = 0; i < sides; i++) adj.set([(i + sides - 1) % sides, 0xffffffff, (i + 1) % sides], 3 * i);
      x.abi.wr(ppAdj, blobObj(x, new Uint8Array(adj.buffer)));
    }
    ob.ref = 1; x.abi.wr(ppMesh, m);
    return S_OK;
  };
  // D3DXCreateBox as Wine's: a unit cube scaled, four corners a side (-x, +y, +x, -y, +z, -z), each side
  // two faces (a, a+1, a+2) and (a+2, a+3, a); Wine's adjacency table. Atrium (2008) builds with boxes.
  const BOX = [-1, -1, -1, -1, -1, 1, -1, 1, 1, -1, 1, -1, -1, 1, -1, -1, 1, 1, 1, 1, 1, 1, 1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1, -1, -1,
    -1, -1, 1, -1, -1, -1, 1, -1, -1, 1, -1, 1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1, -1, -1, -1, -1, 1, -1, 1, 1, -1, 1, -1, -1];
  const BOX_NORMALS = [-1, 0, 0, 0, 1, 0, 1, 0, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1];
  const BOX_ADJ = [6, 9, 1, 2, 10, 0, 1, 9, 3, 4, 10, 2, 3, 8, 5, 7, 11, 4, 0, 11, 7, 5, 8, 6, 7, 4, 9, 2, 0, 8, 1, 3, 11, 5, 6, 10];
  const createBox = (x, devPtr, w, hh, dd, ppMesh, ppAdj) => {
    if (!devPtr || w < 0 || hh < 0 || dd < 0 || !ppMesh) return D3DERR_INVALIDCALL;
    const m = meshFVF(x, 12, 24, 0x10, 0x12, devPtr), v = new Float32Array(6 * 24), idx = new Uint16Array(36);
    for (let i = 0; i < 24; i++) v.set([w * BOX[3 * i] / 2, hh * BOX[3 * i + 1] / 2, dd * BOX[3 * i + 2] / 2, ...BOX_NORMALS.slice(3 * (i >> 2), 3 * (i >> 2) + 3)], 6 * i);
    for (let i = 0, f = 0; i < 12; i++, f += 2) idx.set([f, f + 1, i % 2 ? f - 2 : f + 2], 3 * i);
    const pp = x.win.heapAlloc(4);
    mesh.LockVertexBuffer(x, m, 0, pp); x.write(x.r32(pp), new Uint8Array(v.buffer)); mesh.UnlockVertexBuffer(x, m);
    mesh.LockIndexBuffer(x, m, 0, pp); x.write(x.r32(pp), new Uint8Array(idx.buffer)); mesh.UnlockIndexBuffer(x, m);
    if (ppAdj) x.abi.wr(ppAdj, blobObj(x, new Uint8Array(Uint32Array.from(BOX_ADJ).buffer)));
    o(m).ref = 1; x.abi.wr(ppMesh, m);
    return S_OK;
  };
  // D3DXCreateText: the text in the font selected into `hdc`, a mesh of XYZ | NORMAL in ems
  // (src/win32/textmesh.js, Wine's algorithm), its glyphs' metrics in ems if asked. As Wine: no adjacency.
  const createText = (x, devPtr, hdc, text, deviation, extrusion, ppMesh, ppAdj, pGM) => {
    if (!devPtr || !hdc || !text || deviation < 0 || extrusion < 0 || !ppMesh) return D3DERR_INVALIDCALL;
    if (ppAdj) throw new Error('mirage-win32: D3DXCreateText: the adjacency out is not made');
    const font = st.dcFont(hdc);
    if (!font) {
      const f = st.gdi.get(st.dcFonts.get(hdc));
      throw new Error(`mirage-win32: D3DXCreateText: no font '${f ? f.face : '?'}' here (the page hands over Tahoma or DejaVu Sans when the image lists it in machine.fonts)`);
    }
    const tm = textMesh(font, ppemForHeight(font, font.em), text, deviation, extrusion);
    if (!tm || tm.nVerts > 0x10000) return D3DERR_INVALIDCALL;
    const m = meshFVF(x, tm.nFaces, tm.nVerts, 0x10 /* D3DXMESH_MANAGED */, 0x12 /* XYZ | NORMAL */, devPtr), pp = x.win.heapAlloc(4);
    mesh.LockVertexBuffer(x, m, 0, pp); x.write(x.r32(pp), new Uint8Array(tm.verts.buffer)); mesh.UnlockVertexBuffer(x, m);
    mesh.LockIndexBuffer(x, m, 0, pp); x.write(x.r32(pp), new Uint8Array(tm.faces.buffer)); mesh.UnlockIndexBuffer(x, m);
    // GLYPHMETRICSFLOAT: black box x, y, origin x, y, cell increment x, y
    if (pGM) tm.metrics.forEach((g, i) => x.write(pGM + 24 * i, new Uint8Array(new Float32Array([g.blackBoxX, g.blackBoxY, g.originX, g.originY, g.cellIncX, 0]).buffer)));
    o(m).ref = 1; x.abi.wr(ppMesh, m);
    return S_OK;
  };
  const latin1 = (x, p) => { let s = ''; for (let c; (c = x.r8(p)); p++) s += String.fromCharCode(c); return s; };
  const utf16 = (x, p) => { let s = ''; for (let c; (c = x.r16(p)); p += 2) s += String.fromCharCode(c); return s; };
  // D3DXTessellateNPatches: each triangle cut into segs x segs, its points on the PN triangle (Vlachos,
  // Peters, Boyd, Mitchell, "Curved PN Triangles", 2001) its corners' positions and normals make — the
  // position cubic, the normal linear (or quadratic), the other parts of the vertex linear. A face's
  // pieces keep its winding and its attribute. Wine leaves this function a stub; Elevated (2009) cuts a
  // quad into 512 segments an edge, flat since its normals are the plane's, for its vertex shader to raise.
  const tessellate = (x, self, pAdjIn, segs, quadNormals, ppOut, ppAdjOut) => {
    const m = o(self), n = Math.max(1, Math.round(segs)), parts = fvfParts(m.fvf), S = m.stride;
    if (ppAdjOut) throw new Error('mirage-win32: D3DXTessellateNPatches: the adjacency out is not made');
    const hasN = parts.find((e) => e[0] === 'normal'), nOff = hasN ? hasN[2] : -1;
    const per = (n + 1) * (n + 2) / 2, verts = m.faces * per, faces = m.faces * n * n;
    if (!(m.options & 1) && verts > 0x10000) return D3DERR_INVALIDCALL;
    const pl = x.win.heapAlloc(4), i32 = m.options & 1;
    mesh.LockVertexBuffer(x, self, 0, pl); const src = x.bytes(x.r32(pl), m.verts * S), sf = new Float32Array(src.slice().buffer);
    mesh.LockIndexBuffer(x, self, 0, pl); const ia = x.r32(pl), idx = (k) => (i32 ? x.r32(ia + 4 * k) : x.r16(ia + 2 * k));
    const out = meshFVF(x, faces, verts, m.options, m.fvf, m.devPtr), ob = o(out);
    const vb = new Uint8Array(verts * S), vf = new Float32Array(vb.buffer), ib = i32 ? new Uint32Array(3 * faces) : new Uint16Array(3 * faces);
    const attrs = new Uint32Array(faces), sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
    let vo = 0, io = 0, fo = 0;
    for (let f = 0; f < m.faces; f++) {
      const c = [idx(3 * f), idx(3 * f + 1), idx(3 * f + 2)];
      const P = c.map((v) => Array.from(sf.subarray(v * S / 4, v * S / 4 + 3)));
      const N = c.map((v) => (hasN ? Array.from(sf.subarray((v * S + nOff) / 4, (v * S + nOff) / 4 + 3)) : [0, 0, 0]));
      // the cubic's control points: b[i][j] the one two thirds of the way from corner i towards corner j
      const b = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? P[i] : P[i].map((p, k) => (2 * p + P[j][k] - dot(sub(P[j], P[i]), N[i]) * N[i][k]) / 3))));
      const E = [0, 1, 2].map((k) => (b[0][1][k] + b[1][0][k] + b[1][2][k] + b[2][1][k] + b[2][0][k] + b[0][2][k]) / 6);
      const V = [0, 1, 2].map((k) => (P[0][k] + P[1][k] + P[2][k]) / 3), b111 = E.map((e, k) => e + (e - V[k]) / 2);
      const nm = [0, 1, 2].map((i) => [0, 1, 2].map((j) => { if (i === j) return N[i]; const d = sub(P[j], P[i]), s2 = N[i].map((v, k) => v + N[j][k]);
        const t = dot(d, d) ? 2 * dot(d, s2) / dot(d, d) : 0; return norm(s2.map((v, k) => v - t * d[k])); }));
      const first = vo / S;
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
        const w = [1 - (i + j) / n, i / n, j / n], at = vo;
        // every part linear first, then position and normal as the patch says
        for (const [name, size, off] of parts) {
          if (name === 'diffuse' || name === 'specular') { for (let k = 0; k < 4; k++) vb[at + off + k] = Math.round(w[0] * src[c[0] * S + off + k] + w[1] * src[c[1] * S + off + k] + w[2] * src[c[2] * S + off + k]); continue; }
          for (let k = off; k < off + size; k += 4) for (let q = 0; q < 3; q++) vf[(at + k) / 4] += w[q] * sf[(c[q] * S + k) / 4];
        }
        for (let k = 0; k < 3; k++) {
          const [a, u, v] = w;
          vf[at / 4 + k] = P[0][k] * a ** 3 + P[1][k] * u ** 3 + P[2][k] * v ** 3 + 3 * (b[0][1][k] * a * a * u + b[1][0][k] * a * u * u + b[0][2][k] * a * a * v
            + b[1][2][k] * u * u * v + b[2][0][k] * a * v * v + b[2][1][k] * u * v * v) + 6 * b111[k] * a * u * v;
        }
        if (hasN) {
          const [a, u, v] = w, nn = quadNormals
            ? [0, 1, 2].map((k) => N[0][k] * a * a + N[1][k] * u * u + N[2][k] * v * v + nm[0][1][k] * a * u + nm[1][2][k] * u * v + nm[0][2][k] * a * v)
            : [0, 1, 2].map((k) => N[0][k] * a + N[1][k] * u + N[2][k] * v);
          vf.set(norm(nn), (at + nOff) / 4);
        }
        vo += S;
      }
      const at = (i, j) => first + i * (n + 1) - (i * (i - 1)) / 2 + j;          // the point (i, j) of row i
      for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) {
        ib.set([at(i, j), at(i + 1, j), at(i, j + 1)], io); io += 3; attrs[fo++] = x.r32(m.attr + 4 * f);
        if (j < n - i - 1) { ib.set([at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], io); io += 3; attrs[fo++] = x.r32(m.attr + 4 * f); }
      }
    }
    mesh.LockVertexBuffer(x, out, 0, pl); x.write(x.r32(pl), vb); mesh.UnlockVertexBuffer(x, out);
    mesh.LockIndexBuffer(x, out, 0, pl); x.write(x.r32(pl), new Uint8Array(ib.buffer)); mesh.UnlockIndexBuffer(x, out);
    x.write(ob.attr, new Uint8Array(attrs.buffer));
    x.abi.wr(ppOut, out); return S_OK;
  };
  // D3DXFillTexture(texture, function, data): the program's function called for each texel of each level,
  // (D3DXVECTOR4 *out, const D3DXVECTOR2 *coord, const D3DXVECTOR2 *texelSize, void *data), stdcall, the
  // coordinate the texel's centre (Wine's d3dx9_36/texture.c). A function of the program is called by
  // code made here: D3DXFillTexture's return address becomes a loop that traps into
  // MIRAGE_FillTextureNext (store what the last call wrote, place the next texel; 0 when there is none),
  // calls the function, and at the end traps into MIRAGE_FillTextureDone (S_OK) and returns to the caller.
  let fill = null;
  const fillTexture = (x, pTex, fn, data) => {
    const t = o(pTex), esp = x.cpu.reg[4] >>> 0, ret = x.r32(esp);
    const mem = galloc(x, 128), out = mem + 64, coord = mem + 80, size = mem + 88, code = mem;
    const b32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];
    const trap = (name) => { const m = [...x.win.modules.values()].find((d) => d.exports.has(name)); return x.r32(m.exports.get(name) + 1); };   // its stub's MOV EAX
    const next = trap('MIRAGE_FillTextureNext'), done = trap('MIRAGE_FillTextureDone');
    x.write(code, Uint8Array.from([
      0xb8, ...b32(next), 0xcd, 0x80, 0x85, 0xc0, 0x74, 29,                      // loop: next; jz done
      0x68, ...b32(data), 0x68, ...b32(size), 0x68, ...b32(coord), 0x68, ...b32(out),
      0xb8, ...b32(fn), 0xff, 0xd0, 0xeb, 0xd8,                                 //   call the function; jmp loop
      0xb8, ...b32(done), 0xcd, 0x80, 0x68, ...b32(ret), 0xc3,                  // done: S_OK, back to the caller
    ]));
    fill = { t, level: 0, i: -1, out, coord, size, bytes: null };
    x.w32(esp, code);
    return S_OK;
  };
  const fillNext = (x) => {
    const f = fill, t = f.t;
    for (;;) {
      const [w, hh] = levelSize(t, f.level), bpp = BPP[t.format] || 4;
      if (!f.bytes) f.bytes = new DataView(new ArrayBuffer(w * hh * bpp));
      if (f.i >= 0) texel(t.format, [0, 4, 8, 12].map((k) => x.f32(f.out + k)), f.bytes, f.i * bpp);
      if (++f.i < w * hh) {
        const fl = (p, a, b) => { const v = new DataView(new ArrayBuffer(8)); v.setFloat32(0, a, true); v.setFloat32(4, b, true); x.w32(p, v.getUint32(0, true)); x.w32(p + 4, v.getUint32(4, true)); };
        fl(f.coord, ((f.i % w) + 0.5) / w, (Math.floor(f.i / w) + 0.5) / hh); fl(f.size, 1 / w, 1 / hh);
        x.write(f.out, new Uint8Array(16));
        return 1;
      }
      t.dev.textureWrite(t.h, f.level, null, new Uint8Array(f.bytes.buffer), w * bpp);
      if (++f.level >= t.levels) return 0;
      f.i = -1; f.bytes = null;
    }
  };
  const prof = (s) => (x) => { const p = x.win.heapAlloc(8); x.write(p, new TextEncoder().encode(s + '\0')); return p; };
  const d3dx = {
    D3DXCompileShader: ['puppppuppp', d3dxCompile],
    D3DXCreateMatrixStack: ['up', createMatrixStack],
    D3DXCreateBox: ['pfffpp', createBox],
    D3DXCreateMeshFVF: ['uuuupp', (x, faces, verts, options, fvf, dev, pp) => {
      if (!faces || !verts || !dev || !pp || (!(options & 1) && verts > 0x10000)) return D3DERR_INVALIDCALL;
      x.abi.wr(pp, meshFVF(x, faces, verts, options, fvf, dev)); return S_OK;
    }],
    D3DXCreatePolygon: ['pfupp', createPolygon],
    D3DXCreateTextA: ['pppffppp', (x, dev, hdc, p, ...r) => createText(x, dev, hdc, p && latin1(x, p), ...r)],
    D3DXCreateTextW: ['pppffppp', (x, dev, hdc, p, ...r) => createText(x, dev, hdc, p && utf16(x, p), ...r)],
    D3DXCreateSkinInfoFVF: ['uuup', createSkinInfoFVF],
    D3DXComputeNormals: ['pp', computeNormals],
    D3DXCreateTextureShader: ['pp', createTextureShader],
    D3DXFillTextureTX: ['pp', fillTextureTX],
    D3DXTessellateNPatches: ['ppfupp', tessellate],
    D3DXFillTexture: ['ppp', fillTexture],
    MIRAGE_FillTextureNext: ['', fillNext],
    MIRAGE_FillTextureDone: ['', () => { fill = null; return S_OK; }],
    D3DXGetFVFVertexSize: ['u', (x, fvf) => fvfSize(fvf)],
    D3DXGetPixelShaderProfile: ['p', prof('ps_3_0')], D3DXGetVertexShaderProfile: ['p', prof('vs_3_0')],
    D3DXGetShaderVersion: ['p', (x, p) => x.r32(p)],
    ...d3dxMath(),
  };

  // ---- Direct3D 8: Direct3D 9's methods, with what differs translated (see VTABLES' note) ----------------
  // The texture stage states that became sampler states: ADDRESSU..MAXANISOTROPY, ADDRESSW.
  const SAMPLER8 = { 13: 1, 14: 2, 15: 4, 16: 5, 17: 6, 18: 7, 19: 8, 20: 9, 21: 10, 25: 3 };
  let scratch = 0;
  const scratchAt = (x) => (scratch ||= x.win.heapAlloc(64));
  // D3DCAPS8: D3DCAPS9's first 212 bytes; vertex shader 1.1, pixel shader 1.4.
  const caps8 = (x) => { const c = model(x).getDeviceCaps().slice(0, 212), v = new DataView(c.buffer); v.setUint32(196, 0xfffe0101, true); v.setUint32(204, 0xffff0104, true); return c; };
  // D3DSURFACE_DESC8: D3DSURFACE_DESC9's offsets, with the size in bytes at 16 (D3D9's multisample type there).
  const withSize = (x, p) => { const w = x.r32(p + 24), hh = x.r32(p + 28); { const { pitch, rows } = layoutOf(x.r32(p), w, hh); x.w32(p + 16, pitch * rows); } x.w32(p + 20, 0); return S_OK; };
  const d3d8 = {
    RegisterSoftwareDevice: () => E_FAIL, GetAdapterCount: () => 1,
    GetAdapterIdentifier: (x, self, ad, fl, p) => { x.write(p, new Uint8Array(1068)); x.write(p, new TextEncoder().encode('prism')); x.write(p + 512, new TextEncoder().encode('PRISM Direct3D 8 on WebGL2')); return S_OK; },
    GetAdapterModeCount: () => adapterModes(22, 23).length,
    EnumAdapterModes: (x, self, ad, i, p) => enumMode(x, adapterModes(22, 23), i, p),
    GetAdapterDisplayMode: d3d9.GetAdapterDisplayMode, CheckDeviceType: d3d9.CheckDeviceType, CheckDeviceFormat: d3d9.CheckDeviceFormat,
    CheckDeviceMultiSampleType: (x, self, ad, type, fmt, win, ms) => (ms <= 1 ? S_OK : D3DERR_NOTAVAILABLE),
    CheckDepthStencilMatch: () => S_OK, GetAdapterMonitor: () => 1,
    GetDeviceCaps: (x, self, ad, type, p) => { x.write(p, caps8(x)); return S_OK; },
    // D3DPRESENT_PARAMETERS8 laid out as Direct3D 9's (MultiSampleQuality 0 after MultiSampleType), and the
    // size a windowed device took written back.
    CreateDevice: (x, self, ad, type, hwnd, flags, pp, ppDev) => {
      const q = scratchAt(x), r = (k) => x.r32(pp + 4 * k);
      [r(0), r(1), r(2), r(3), r(4), 0, r(5), r(6), r(7), r(8), r(9), r(10), r(11), r(12)].forEach((v, i) => x.w32(q + 4 * i, v));
      const hr = d3d9.CreateDevice(x, self, ad, type, hwnd, flags, q, ppDev, true);
      x.w32(pp, x.r32(q)); x.w32(pp + 4, x.r32(q + 4));
      return hr;
    },
  };
  const device8 = {
    TestCooperativeLevel: device.TestCooperativeLevel, GetAvailableTextureMem: device.GetAvailableTextureMem, ResourceManagerDiscardBytes: () => S_OK,
    GetDirect3D: device.GetDirect3D, GetDeviceCaps: (x, self, p) => { x.write(p, caps8(x)); return S_OK; },
    GetDisplayMode: (x, self, p) => device.GetDisplayMode(x, self, 0, p), GetCreationParameters: device.GetCreationParameters,
    SetCursorProperties: () => S_OK, SetCursorPosition: () => 0, ShowCursor: () => 0,
    Reset: device.Reset, Present: device.Present,
    GetBackBuffer: (x, self, i, type, pp) => device.GetBackBuffer(x, self, 0, i, type, pp),
    GetRasterStatus: (x, self, p) => device.GetRasterStatus(x, self, 0, p),
    SetGammaRamp: () => 0, GetGammaRamp: (x, self, p) => device.GetGammaRamp(x, self, 0, p),
    CreateTexture: (x, self, w, hh, l, u, f, pool, pp) => device.CreateTexture(x, self, w, hh, l, u, f, pool, pp),
    CreateVolumeTexture: (x, self, w, hh, d, l, u, f, pool, pp) => device.CreateVolumeTexture(x, self, w, hh, d, l, u, f, pool, pp),
    CreateCubeTexture: (x, self, e, l, u, f, pool, pp) => device.CreateCubeTexture(x, self, e, l, u, f, pool, pp),
    CreateVertexBuffer: (x, self, n, u, fvf, pool, pp) => device.CreateVertexBuffer(x, self, n, u, fvf, pool, pp),
    CreateIndexBuffer: (x, self, n, u, f, pool, pp) => device.CreateIndexBuffer(x, self, n, u, f, pool, pp),
    CreateRenderTarget: (x, self, w, hh, f, ms, lockable, pp) => device.CreateRenderTarget(x, self, w, hh, f, ms, 0, lockable, pp),
    CreateDepthStencilSurface: (x, self, w, hh, f, ms, pp) => device.CreateDepthStencilSurface(x, self, w, hh, f, ms, 0, 0, pp),
    CreateImageSurface: (x, self, w, hh, f, pp) => device.CreateOffscreenPlainSurface(x, self, w, hh, f, 2, pp),
    // CopyRects: each source rectangle to a point of the destination, the same size (all of it when none is given).
    CopyRects: (x, self, src, pRects, n, dst, pPts) => {
      const rect = (p) => [x.r32(p) | 0, x.r32(p + 4) | 0, x.r32(p + 8) | 0, x.r32(p + 12) | 0];
      if (!pRects || !n) return D(self).stretchRect(h(src), null, h(dst), null, 0) || S_OK;
      for (let i = 0; i < n; i++) {
        const r = rect(pRects + 16 * i), X = pPts ? x.r32(pPts + 8 * i) | 0 : r[0], Y = pPts ? x.r32(pPts + 8 * i + 4) | 0 : r[1];
        D(self).stretchRect(h(src), r, h(dst), [X, Y, X + r[2] - r[0], Y + r[3] - r[1]], 0);
      }
      return S_OK;
    },
    // SetRenderTarget(target or NULL to keep it, depth stencil or NULL for none).
    SetRenderTarget: (x, self, rt, zs) => { if (rt) device.SetRenderTarget(x, self, 0, rt); return device.SetDepthStencilSurface(x, self, zs); },
    GetRenderTarget: (x, self, pp) => device.GetRenderTarget(x, self, 0, pp), GetDepthStencilSurface: device.GetDepthStencilSurface,
    BeginScene: device.BeginScene, EndScene: device.EndScene, Clear: device.Clear,
    SetTransform: device.SetTransform, GetTransform: device.GetTransform, MultiplyTransform: device.MultiplyTransform,
    SetViewport: device.SetViewport, GetViewport: device.GetViewport, SetMaterial: device.SetMaterial, GetMaterial: device.GetMaterial,
    SetLight: device.SetLight, GetLight: device.GetLight, LightEnable: device.LightEnable, GetLightEnable: device.GetLightEnable,
    SetClipPlane: () => S_OK, SetClipStatus: () => S_OK,
    SetRenderState: (x, self, s2, v) => (s2 === 47 ? S_OK : device.SetRenderState(x, self, s2, v)),   // D3DRS_ZBIAS: not D3D9's
    GetRenderState: device.GetRenderState,
    // State blocks: tokens that record nothing.
    BeginStateBlock: () => S_OK, EndStateBlock: (x, self, p) => { x.w32(p, 1); return S_OK; }, CreateStateBlock: (x, self, t, p) => { x.w32(p, 1); return S_OK; },
    ApplyStateBlock: () => S_OK, CaptureStateBlock: () => S_OK, DeleteStateBlock: () => S_OK,
    SetTexture: (x, self, stage, t) => { (o(self).tex8 ??= [])[stage] = t; return device.SetTexture(x, self, stage, t); },
    GetTexture: (x, self, stage, pp) => { const t = (o(self).tex8 || [])[stage] || 0; if (t && o(t)) o(t).ref++; x.abi.wr(pp, t); return S_OK; },
    SetTextureStageState: (x, self, stage, t, v) => { (o(self).tss8 ??= new Map()).set(stage * 64 + t, v >>> 0); return SAMPLER8[t] ? device.SetSamplerState(x, self, stage, SAMPLER8[t], v) : device.SetTextureStageState(x, self, stage, t, v); },
    GetTextureStageState: (x, self, stage, t, p) => { x.w32(p, (o(self).tss8 && o(self).tss8.get(stage * 64 + t)) || 0); return S_OK; },
    ValidateDevice: device.ValidateDevice, GetInfo: () => 1,                                  // S_FALSE: nothing to tell
    SetPaletteEntries: () => S_OK, SetCurrentTexturePalette: () => S_OK,
    DrawPrimitive: device.DrawPrimitive, DrawPrimitiveUP: device.DrawPrimitiveUP, DrawIndexedPrimitiveUP: device.DrawIndexedPrimitiveUP,
    // The base vertex index came with SetIndices.
    DrawIndexedPrimitive: (x, self, type, minIndex, numVerts, start, n) => device.DrawIndexedPrimitive(x, self, type, o(self).base8 | 0, minIndex, numVerts, start, n),
    SetIndices: (x, self, b, baseVertex) => { o(self).base8 = baseVertex | 0; return device.SetIndices(x, self, b); },
    SetStreamSource: (x, self, n, b, stride) => device.SetStreamSource(x, self, n, b, 0, stride),
    // A vertex shader handle that is an FVF: the fixed function, with that vertex. Programmable shaders are
    // not here yet (CreateVertexShader: its declaration and vs_1_1 tokens).
    SetVertexShader: (x, self, hnd) => { o(self).vs8 = hnd; device.SetVertexShader(x, self, 0); return device.SetFVF(x, self, hnd); },
    GetVertexShader: (x, self, p) => { x.w32(p, o(self).vs8 | 0); return S_OK; },
    SetPixelShader: (x, self, hnd) => (hnd ? NOT('IDirect3DDevice8', 'SetPixelShader')() : device.SetPixelShader(x, self, 0)),
  };
  const texture8 = { ...resource, ...texture, GetLevelDesc: (x, self, l, p) => { texture.GetLevelDesc(x, self, l, p); return withSize(x, p); } };
  const cube8 = { ...resource, ...cube, GetLevelDesc: (x, self, l, p) => { cube.GetLevelDesc(x, self, l, p); return withSize(x, p); } };
  const surface8 = { ...resource, ...surface, GetDesc: (x, self, p) => { surface.GetDesc(x, self, p); return withSize(x, p); } };
  const swapChain8 = {
    Present: (x, self, a, b, c, d) => device.Present(x, o(self).devPtr, a, b, c, d),
    GetBackBuffer: (x, self, i, type, pp) => device.GetBackBuffer(x, o(self).devPtr, 0, i, type, pp),
  };
  const IMPL8 = {
    IDirect3D8: d3d8, IDirect3DDevice8: device8, IDirect3DTexture8: texture8, IDirect3DCubeTexture8: cube8, IDirect3DVolumeTexture8: { ...resource, ...volume }, IDirect3DSurface8: surface8,
    IDirect3DSwapChain8: swapChain8, IDirect3DVertexBuffer8: { ...resource, ...buffer }, IDirect3DIndexBuffer8: { ...resource, ...buffer },
  };

  // ---- the DLLs: each method a stub of d3d9.dll's, named for its interface ------------------------------
  const IMPL = {
    IDirect3D9: d3d9, IDirect3DDevice9: device, IDirect3DTexture9: { ...resource, ...texture }, IDirect3DCubeTexture9: { ...resource, ...cube }, IDirect3DVolumeTexture9: { ...resource, ...volume }, IDirect3DSwapChain9: swapChain, IDirect3DSurface9: { ...resource, ...surface },
    IDirect3DVertexBuffer9: { ...resource, ...buffer }, IDirect3DIndexBuffer9: { ...resource, ...buffer },
    IDirect3DVertexShader9: shaderObj, IDirect3DPixelShader9: shaderObj, IDirect3DVertexDeclaration9: shaderObj, IDirect3DQuery9: query,
    ID3DXBuffer: xbuffer, ID3DXConstantTable: ctab, ID3DXMesh: mesh, ID3DXSkinInfo: skin, ID3DXTextureShader: textureShader, ID3DXMatrixStack: matrixStack,
  };
  const fns = {
    Direct3DCreate9: ['u', (x, sdk) => make(x, 'IDirect3D9')],
    D3DPERF_BeginEvent: ['up', () => 0], D3DPERF_EndEvent: ['', () => 0], D3DPERF_SetMarker: ['up', () => 0], D3DPERF_GetStatus: ['', () => 0],
    D3DPERF_SetOptions: ['u', () => 0],
  };
  const fns8 = { Direct3DCreate8: ['u', (x, sdk) => make(x, 'IDirect3D8', { v8: true })] };
  let ord = 1000;
  for (const [iface, ms] of Object.entries(METHODS)) for (const [n, s] of ms) {
    const v8 = /8$/.test(iface), f = unknown[n] || (v8 ? IMPL8 : IMPL)[iface][n] || NOT(iface, n);
    (v8 ? fns8 : fns)[`${iface}::${n}`] = [sigOf(s), f, { ordinal: ord++ }];
  }
  const out = [{ dll: 'd3d9.dll', fns }, { dll: 'd3d8.dll', fns: fns8 }];
  for (let v = 24; v <= 43; v++) out.push({ dll: `d3dx9_${v}.dll`, fns: d3dxExports(v, d3dx, NOT) });
  out.push({ dll: 'dx8vb.dll', fns: dx8vbExports({ ...d3dx, ...d3dxVectorMath() }, NOT) });
  return out;
}

/** dx8vb.dll's exports, numbered as Microsoft's: VB_D3DXname answered by D3DX's own D3DXname. */
function dx8vbExports(impl, NOT) {
  const fns = {};
  DX8VB_NAMES.forEach((n, i) => { const f = impl[n.replace(/^VB_/, '')] || ['', NOT('dx8vb', n)]; fns[n] = [f[0], f[1], { ...(f[2] || {}), ordinal: i + 1 }]; });
  return fns;
}

/** d3dx9_`v`.dll's exports: its names numbered as Microsoft's, `impl`'s functions or NOT; ours after them. */
function d3dxExports(v, impl, NOT) {
  const names = D3DX_NAMES.trim().split(/\s+/).filter((n) => { const r = D3DX_SPAN[n]; return !r || (v >= r[0] && v <= r[1]); }).map((n) => `D3DX${n}`);
  const fns = {}, add = (n, ord) => { const f = impl[n] || ['', NOT('d3dx9', n)]; fns[n] = [f[0], f[1], { ...(f[2] || {}), ordinal: ord }]; };
  names.forEach((n, i) => add(n, i + 1));
  Object.keys(impl).filter((n) => !fns[n]).forEach((n, i) => add(n, names.length + 1 + i));
  return fns;
}

/** D3DX's math, as d3dx9math.h defines it: row vectors, row-major matrices, left- and right-handed. */
function d3dxMath() {
  // A matrix read and written in one block (not a float at a time through the page map): Atrium makes thousands of
  // matrix-stack and transform calls a frame.
  const rd = (x, p) => x.floats(p, 16);
  const wf = (x, p, vals) => { x.wfloats(p, vals); return p; };
  const vec = (x, p, n) => Array.from({ length: n }, (_, i) => x.f32(p + 4 * i));
  // Written out: a loop over an array filled with integers first took five times as long.
  const mul = (a, b) => [
      0 + a[0] * b[0] + a[1] * b[4] + a[2] * b[8] + a[3] * b[12], 0 + a[0] * b[1] + a[1] * b[5] + a[2] * b[9] + a[3] * b[13], 0 + a[0] * b[2] + a[1] * b[6] + a[2] * b[10] + a[3] * b[14], 0 + a[0] * b[3] + a[1] * b[7] + a[2] * b[11] + a[3] * b[15],
      0 + a[4] * b[0] + a[5] * b[4] + a[6] * b[8] + a[7] * b[12], 0 + a[4] * b[1] + a[5] * b[5] + a[6] * b[9] + a[7] * b[13], 0 + a[4] * b[2] + a[5] * b[6] + a[6] * b[10] + a[7] * b[14], 0 + a[4] * b[3] + a[5] * b[7] + a[6] * b[11] + a[7] * b[15],
      0 + a[8] * b[0] + a[9] * b[4] + a[10] * b[8] + a[11] * b[12], 0 + a[8] * b[1] + a[9] * b[5] + a[10] * b[9] + a[11] * b[13], 0 + a[8] * b[2] + a[9] * b[6] + a[10] * b[10] + a[11] * b[14], 0 + a[8] * b[3] + a[9] * b[7] + a[10] * b[11] + a[11] * b[15],
      0 + a[12] * b[0] + a[13] * b[4] + a[14] * b[8] + a[15] * b[12], 0 + a[12] * b[1] + a[13] * b[5] + a[14] * b[9] + a[15] * b[13], 0 + a[12] * b[2] + a[13] * b[6] + a[14] * b[10] + a[15] * b[14], 0 + a[12] * b[3] + a[13] * b[7] + a[14] * b[11] + a[15] * b[15]];
  const norm = (v) => { const l = Math.hypot(...v); return l ? v.map((c) => c / l) : v.map(() => 0); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a.reduce((s, c, i) => s + c * b[i], 0);
  const lookAt = (eye, z, up) => { const xa = norm(cross(up, z)), ya = cross(z, xa);
    return [xa[0], ya[0], z[0], 0, xa[1], ya[1], z[1], 0, xa[2], ya[2], z[2], 0, -dot(xa, eye), -dot(ya, eye), -dot(z, eye), 1]; };
  const rotX = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; };
  const rotY = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; };
  const rotZ = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; };
  const inverse = (m) => {
    const a = [...m], inv = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    let det = 1;
    for (let c = 0; c < 4; c++) {
      let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(a[r * 4 + c]) > Math.abs(a[p * 4 + c])) p = r;
      if (!a[p * 4 + c]) return [null, 0];
      if (p !== c) { for (let k = 0; k < 4; k++) { [a[c * 4 + k], a[p * 4 + k]] = [a[p * 4 + k], a[c * 4 + k]]; [inv[c * 4 + k], inv[p * 4 + k]] = [inv[p * 4 + k], inv[c * 4 + k]]; } det = -det; }
      const d = a[c * 4 + c]; det *= d;
      for (let k = 0; k < 4; k++) { a[c * 4 + k] /= d; inv[c * 4 + k] /= d; }
      for (let r = 0; r < 4; r++) if (r !== c) { const f = a[r * 4 + c]; for (let k = 0; k < 4; k++) { a[r * 4 + k] -= f * a[c * 4 + k]; inv[r * 4 + k] -= f * inv[c * 4 + k]; } }
    }
    return [inv, det];
  };
  // A matrix maker; its `pure` the matrix itself, for ID3DXMatrixStack's operations.
  const M = (sig, f) => Object.assign([sig, (x, out, ...a) => wf(x, out, f(x, ...a))], { pure: f });
  // D3DXVec3TransformCoordArray(out, outStride, in, inStride, matrix, n) and its kin: each vector as the
  // single function transforms it, strided both ways.
  // The vectors are read in one block and written in one; between them a kernel goes from an array of singles to another,
  // `a` and `b` singles from one vector to the next, with the single function's arithmetic (Atrium transforms its scene's
  // every vertex so, each frame). Strides that are no whole number of singles are packed first.
  const ARR = (n, k, kernel) => ['pupupu', (x, out, os, pin, is, pm, count) => {
    if (!count) return out;
    const m = rd(x, pm), src = new Uint8Array(x.bytes(pin, is * (count - 1) + 4 * n)), span = os * (count - 1) + 4 * k;
    const dst = os === 4 * k ? new Uint8Array(span) : new Uint8Array(x.bytes(out, span));   // a stride's gaps kept
    if (((is | os) & 3) === 0) kernel(new Float32Array(src.buffer), is >> 2, new Float32Array(dst.buffer), os >> 2, m, count);
    else {
      const from = new Uint8Array(4 * n * count), to = new Uint8Array(4 * k * count);
      for (let i = 0; i < count; i++) for (let c = 0; c < 4 * n; c++) from[4 * n * i + c] = src[is * i + c];
      kernel(new Float32Array(from.buffer), n, new Float32Array(to.buffer), k, m, count);
      for (let i = 0; i < count; i++) for (let c = 0; c < 4 * k; c++) dst[os * i + c] = to[4 * k * i + c];
    }
    x.write(out, dst);
    return out;
  }];
  const fns = {
    D3DXVec3TransformCoordArray: ARR(3, 3, (s, a, d, b, m, count) => { for (let i = 0, p = 0, o = 0; i < count; i++, p += a, o += b) {
      const u = s[p], v = s[p + 1], z = s[p + 2], w = u * m[3] + v * m[7] + z * m[11] + m[15];
      d[o] = (u * m[0] + v * m[4] + z * m[8] + m[12]) / w; d[o + 1] = (u * m[1] + v * m[5] + z * m[9] + m[13]) / w; d[o + 2] = (u * m[2] + v * m[6] + z * m[10] + m[14]) / w;
    } }),
    D3DXVec3TransformNormalArray: ARR(3, 3, (s, a, d, b, m, count) => { for (let i = 0, p = 0, o = 0; i < count; i++, p += a, o += b) {
      const u = s[p], v = s[p + 1], z = s[p + 2];
      d[o] = u * m[0] + v * m[4] + z * m[8]; d[o + 1] = u * m[1] + v * m[5] + z * m[9]; d[o + 2] = u * m[2] + v * m[6] + z * m[10];
    } }),
    D3DXVec3TransformArray: ARR(3, 4, (s, a, d, b, m, count) => { for (let i = 0, p = 0, o = 0; i < count; i++, p += a, o += b) {
      const u = s[p], v = s[p + 1], z = s[p + 2];
      for (let j = 0; j < 4; j++) d[o + j] = u * m[j] + v * m[4 + j] + z * m[8 + j] + m[12 + j];
    } }),
    D3DXVec4TransformArray: ARR(4, 4, (s, a, d, b, m, count) => { for (let i = 0, p = 0, o = 0; i < count; i++, p += a, o += b) {
      const u = s[p], v = s[p + 1], z = s[p + 2], w = s[p + 3];
      for (let j = 0; j < 4; j++) d[o + j] = 0 + u * m[j] + v * m[4 + j] + z * m[8 + j] + w * m[12 + j];
    } }),
    D3DXMatrixIdentity: M('p', () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    D3DXMatrixMultiply: M('ppp', (x, a, b) => mul(rd(x, a), rd(x, b))),
    D3DXMatrixMultiplyTranspose: M('ppp', (x, a, b) => { const m = mul(rd(x, a), rd(x, b)); return m.map((_, i) => m[(i % 4) * 4 + (i >> 2)]); }),
    D3DXMatrixTranspose: M('pp', (x, a) => { const m = rd(x, a); return m.map((_, i) => m[(i % 4) * 4 + (i >> 2)]); }),
    D3DXMatrixInverse: ['ppp', (x, out, pDet, a) => { const [inv, det] = inverse(rd(x, a)); if (pDet) wf(x, pDet, [det]); return inv ? wf(x, out, inv) : 0; }],
    D3DXMatrixTranslation: M('pfff', (x, tx, ty, tz) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, tx, ty, tz, 1]),
    D3DXMatrixScaling: M('pfff', (x, sx, sy, sz) => [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, 0, 0, 0, 1]),
    D3DXMatrixRotationX: M('pf', (x, a) => rotX(a)), D3DXMatrixRotationY: M('pf', (x, a) => rotY(a)), D3DXMatrixRotationZ: M('pf', (x, a) => rotZ(a)),
    D3DXMatrixRotationYawPitchRoll: M('pfff', (x, yaw, pitch, roll) => mul(mul(rotZ(roll), rotX(pitch)), rotY(yaw))),
    D3DXMatrixRotationAxis: M('ppf', (x, pv, a) => {
      const [u, v, w] = norm(vec(x, pv, 3)), c = Math.cos(a), s = Math.sin(a), t = 1 - c;
      return [t * u * u + c, t * u * v + s * w, t * u * w - s * v, 0, t * u * v - s * w, t * v * v + c, t * v * w + s * u, 0,
        t * u * w + s * v, t * v * w - s * u, t * w * w + c, 0, 0, 0, 0, 1];
    }),
    D3DXMatrixLookAtLH: M('pppp', (x, e, at, up) => { const eye = vec(x, e, 3); return lookAt(eye, norm(vec(x, at, 3).map((c, i) => c - eye[i])), vec(x, up, 3)); }),
    D3DXMatrixLookAtRH: M('pppp', (x, e, at, up) => { const eye = vec(x, e, 3); return lookAt(eye, norm(eye.map((c, i) => c - x.f32(at + 4 * i))), vec(x, up, 3)); }),
    D3DXMatrixPerspectiveFovLH: M('pffff', (x, fovy, asp, zn, zf) => { const ys = 1 / Math.tan(fovy / 2); return [ys / asp, 0, 0, 0, 0, ys, 0, 0, 0, 0, zf / (zf - zn), 1, 0, 0, -zn * zf / (zf - zn), 0]; }),
    D3DXMatrixPerspectiveFovRH: M('pffff', (x, fovy, asp, zn, zf) => { const ys = 1 / Math.tan(fovy / 2); return [ys / asp, 0, 0, 0, 0, ys, 0, 0, 0, 0, zf / (zn - zf), -1, 0, 0, zn * zf / (zn - zf), 0]; }),
    D3DXMatrixPerspectiveLH: M('pffff', (x, w, hh, zn, zf) => [2 * zn / w, 0, 0, 0, 0, 2 * zn / hh, 0, 0, 0, 0, zf / (zf - zn), 1, 0, 0, zn * zf / (zn - zf), 0]),
    D3DXMatrixOrthoLH: M('pffff', (x, w, hh, zn, zf) => [2 / w, 0, 0, 0, 0, 2 / hh, 0, 0, 0, 0, 1 / (zf - zn), 0, 0, 0, zn / (zn - zf), 1]),
    D3DXMatrixOrthoOffCenterLH: M('pffffff', (x, l, r, b, t, zn, zf) => [2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, 1 / (zf - zn), 0,
      (l + r) / (l - r), (t + b) / (b - t), zn / (zn - zf), 1]),
    D3DXVec3Normalize: M('pp', (x, v) => norm(vec(x, v, 3))),
    D3DXVec3TransformCoord: M('ppp', (x, v, pm) => { const [a, b, c] = vec(x, v, 3), m = rd(x, pm), r = [0, 1, 2, 3].map((j) => a * m[j] + b * m[4 + j] + c * m[8 + j] + m[12 + j]); return r.slice(0, 3).map((q) => q / r[3]); }),
    D3DXVec3TransformNormal: M('ppp', (x, v, pm) => { const [a, b, c] = vec(x, v, 3), m = rd(x, pm); return [0, 1, 2].map((j) => a * m[j] + b * m[4 + j] + c * m[8 + j]); }),
    D3DXVec3Transform: M('ppp', (x, v, pm) => { const [a, b, c] = vec(x, v, 3), m = rd(x, pm); return [0, 1, 2, 3].map((j) => a * m[j] + b * m[4 + j] + c * m[8 + j] + m[12 + j]); }),
    D3DXVec4Transform: M('ppp', (x, v, pm) => { const q = vec(x, v, 4), m = rd(x, pm); return [0, 1, 2, 3].map((j) => q.reduce((s, c, k) => s + c * m[k * 4 + j], 0)); }),
  };
  // its helpers for ID3DXMatrixStack, out of the exports' sight
  return Object.defineProperties(fns, { read: { value: rd }, write: { value: wf }, mul: { value: mul } });
}

/**
 * The rest of D3DX's math, as d3dx9math.inl and d3dx9_36/math.c compute it: what d3dx9 has inline in its
 * header and so does not export, but dx8vb.dll does (VB_D3DX...). Vectors of 2, 3 or 4 floats,
 * quaternions (x, y, z, w), planes (a, b, c, d), colours (r, g, b, a); a float result on the x87 stack.
 */
export function d3dxVectorMath() {
  const vec = (x, p, n) => Array.from({ length: n }, (_, i) => x.f32(p + 4 * i));
  const wf = (x, p, vals) => { const f = new Float32Array(vals), u = new Uint32Array(f.buffer); u.forEach((v, i) => x.w32(p + 4 * i, v)); return p; };
  // A matrix maker; its `pure` the matrix itself, for ID3DXMatrixStack's operations.
  const M = (sig, f) => Object.assign([sig, (x, out, ...a) => wf(x, out, f(x, ...a))], { pure: f });
  const F = (sig, f) => [sig, (x, ...a) => ({ st0: Math.fround(f(x, ...a)) })];
  const dot = (a, b) => a.reduce((s, c, i) => s + c * b[i], 0);
  const out = {};
  for (const n of [2, 3, 4]) {
    const V = `D3DXVec${n}`, v = (x, p) => vec(x, p, n);
    out[`${V}Length`] = F('p', (x, a) => Math.hypot(...v(x, a)));
    out[`${V}LengthSq`] = F('p', (x, a) => dot(v(x, a), v(x, a)));
    out[`${V}Dot`] = F('pp', (x, a, b) => dot(v(x, a), v(x, b)));
    out[`${V}Add`] = M('ppp', (x, a, b) => { const q = v(x, b); return v(x, a).map((c, i) => c + q[i]); });
    out[`${V}Subtract`] = M('ppp', (x, a, b) => { const q = v(x, b); return v(x, a).map((c, i) => c - q[i]); });
    out[`${V}Minimize`] = M('ppp', (x, a, b) => { const q = v(x, b); return v(x, a).map((c, i) => Math.min(c, q[i])); });
    out[`${V}Maximize`] = M('ppp', (x, a, b) => { const q = v(x, b); return v(x, a).map((c, i) => Math.max(c, q[i])); });
    out[`${V}Scale`] = M('ppf', (x, a, s) => v(x, a).map((c) => c * s));
    out[`${V}Lerp`] = M('pppf', (x, a, b, s) => { const q = v(x, b); return v(x, a).map((c, i) => c + s * (q[i] - c)); });
    out[`${V}Normalize`] = M('pp', (x, a) => { const q = v(x, a), l = Math.hypot(...q); return l ? q.map((c) => c / l) : q.map(() => 0); });
    out[`${V}Hermite`] = M('pppppf', (x, p1, t1, p2, t2, s) => {
      const s2 = s * s, s3 = s2 * s, h1 = 2 * s3 - 3 * s2 + 1, h2 = s3 - 2 * s2 + s, h3 = -2 * s3 + 3 * s2, h4 = s3 - s2;
      const [a, b, c, d] = [p1, t1, p2, t2].map((p) => v(x, p));
      return a.map((_, i) => h1 * a[i] + h2 * b[i] + h3 * c[i] + h4 * d[i]);
    });
    out[`${V}CatmullRom`] = M('pppppf', (x, p0, p1, p2, p3, s) => {
      const [a, b, c, d] = [p0, p1, p2, p3].map((p) => v(x, p)), s2 = s * s, s3 = s2 * s;
      return a.map((_, i) => 0.5 * (2 * b[i] + (c[i] - a[i]) * s + (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i]) * s2 + (d[i] - a[i] + 3 * b[i] - 3 * c[i]) * s3));
    });
    out[`${V}BaryCentric`] = M('ppppff', (x, p1, p2, p3, f, g) => { const [a, b, c] = [p1, p2, p3].map((p) => v(x, p)); return a.map((_, i) => a[i] + f * (b[i] - a[i]) + g * (c[i] - a[i])); });
  }
  out.D3DXVec2CCW = F('pp', (x, a, b) => { const [p, q] = [vec(x, a, 2), vec(x, b, 2)]; return p[0] * q[1] - p[1] * q[0]; });
  out.D3DXVec3Cross = M('ppp', (x, a, b) => { const [p, q] = [vec(x, a, 3), vec(x, b, 3)]; return [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]; });
  out.D3DXQuaternionLength = out.D3DXVec4Length; out.D3DXQuaternionLengthSq = out.D3DXVec4LengthSq; out.D3DXQuaternionDot = out.D3DXVec4Dot;
  out.D3DXQuaternionNormalize = out.D3DXVec4Normalize;
  out.D3DXQuaternionIdentity = M('p', () => [0, 0, 0, 1]);
  out.D3DXQuaternionConjugate = M('pp', (x, q) => { const [a, b, c, d] = vec(x, q, 4); return [-a, -b, -c, d]; });
  out.D3DXQuaternionRotationAxis = M('ppf', (x, pv, ang) => { const a = vec(x, pv, 3), l = Math.hypot(...a) || 1, s = Math.sin(ang / 2); return [...a.map((c) => c / l * s), Math.cos(ang / 2)]; });
  // D3DXQuaternionMultiply(out, q1, q2) is the rotation q1 then q2: q2 * q1 in Hamilton's product.
  out.D3DXQuaternionMultiply = M('ppp', (x, p1, p2) => {
    const [ax, ay, az, aw] = vec(x, p2, 4), [bx, by, bz, bw] = vec(x, p1, 4);
    return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
  });
  out.D3DXQuaternionSlerp = M('pppf', (x, p1, p2, t) => {
    const a = vec(x, p1, 4); let b = vec(x, p2, 4), d = dot(a, b);
    if (d < 0) { b = b.map((c) => -c); d = -d; }
    if (1 - d < 1e-3) return a.map((c, i) => c + t * (b[i] - c));
    const th = Math.acos(d), s = Math.sin(th), k0 = Math.sin((1 - t) * th) / s, k1 = Math.sin(t * th) / s;
    return a.map((c, i) => k0 * c + k1 * b[i]);
  });
  out.D3DXMatrixRotationQuaternion = M('pp', (x, pq) => {
    const [a, b, c, d] = vec(x, pq, 4);
    return [1 - 2 * (b * b + c * c), 2 * (a * b + c * d), 2 * (a * c - b * d), 0, 2 * (a * b - c * d), 1 - 2 * (a * a + c * c), 2 * (b * c + a * d), 0,
      2 * (a * c + b * d), 2 * (b * c - a * d), 1 - 2 * (a * a + b * b), 0, 0, 0, 0, 1];
  });
  out.D3DXPlaneDot = F('pp', (x, p, v) => dot(vec(x, p, 4), vec(x, v, 4)));
  out.D3DXPlaneDotCoord = F('pp', (x, p, v) => dot(vec(x, p, 4), [...vec(x, v, 3), 1]));
  out.D3DXPlaneDotNormal = F('pp', (x, p, v) => dot(vec(x, p, 3), vec(x, v, 3)));
  out.D3DXPlaneNormalize = M('pp', (x, p) => { const q = vec(x, p, 4), l = Math.hypot(q[0], q[1], q[2]); return l ? q.map((c) => c / l) : [0, 0, 0, 0]; });
  out.D3DXColorNegative = M('pp', (x, c) => { const q = vec(x, c, 4); return [1 - q[0], 1 - q[1], 1 - q[2], q[3]]; });
  out.D3DXColorAdd = out.D3DXVec4Add; out.D3DXColorSubtract = out.D3DXVec4Subtract; out.D3DXColorScale = out.D3DXVec4Scale; out.D3DXColorLerp = out.D3DXVec4Lerp;
  out.D3DXColorModulate = M('ppp', (x, a, b) => { const q = vec(x, b, 4); return vec(x, a, 4).map((c, i) => c * q[i]); });
  return out;
}
