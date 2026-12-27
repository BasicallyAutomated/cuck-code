/**
 * The "3D views" gallery section: Scene3D (sample shapes coloured from the scene palette), Scene3DFallback, the
 * ModelViewer over the mock's generated lamp (and the same lamp refused by a tight limit), and the viewer's parts
 * (ModelLoadProgress, ModelStats, ModelNotice). The sample shapes are this section's own scene content, the way a
 * library part would draw its scene inside a Scene3D.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { useSampleModel } from '../sample-model.ts';
import {
  Grid,
  ModelLoadProgress,
  ModelNotice,
  ModelStats,
  ModelViewer,
  Scene3D,
  Scene3DFallback,
  Stack,
  useScene3DPalette,
} from '@cuckcode/ui';

/** Three shapes on a plinth, each in a chart-palette slot (sample scene content). */
function SampleShapes() {
  const palette = useScene3DPalette();
  return (
    <group>
      <mesh position={[0, -0.6, 0]}>
        <cylinderGeometry args={[2.2, 2.3, 0.2, 48]} />
        <meshStandardMaterial color={palette.gridMinor} roughness={0.9} />
      </mesh>
      <mesh position={[-1.1, 0, 0.3]} rotation={[0, 0.5, 0]}>
        <boxGeometry args={[0.9, 0.9, 0.9]} />
        <meshStandardMaterial color={palette.series1} roughness={0.5} />
      </mesh>
      <mesh position={[0.2, -0.05, -0.6]}>
        <sphereGeometry args={[0.5, 32, 16]} />
        <meshStandardMaterial color={palette.series2} roughness={0.3} metalness={0.2} />
      </mesh>
      <mesh position={[1.15, -0.1, 0.5]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.38, 0.14, 16, 48]} />
        <meshStandardMaterial color={palette.series3} roughness={0.4} />
      </mesh>
    </group>
  );
}

const SAMPLE_STATS = { triangles: 1_976, vertices: 1_423, drawCalls: 4, materials: 4, textures: 0, bytes: 41_312 };

export function ThreeDSection() {
  const lamp = useSampleModel('gallery-lamp');
  const refused = useSampleModel('gallery-lamp-refused');
  return (
    <GallerySection name="three-d" title={t('gallery.threeD.title')}>
      <Stack gap="6">
        <Specimen caption={t('gallery.threeD.scene3D.caption')}>
          <Scene3D
            label={t('gallery.threeD.scene3D.label')}
            description={t('gallery.threeD.scene3D.description')}
            view={{ position: [3.2, 2.4, 4.2], target: [0, -0.2, 0] }}
            size="sm"
          >
            <SampleShapes />
          </Scene3D>
        </Specimen>
        <Specimen caption={t('gallery.threeD.modelViewer.caption')}>
          <ModelViewer
            label={t('gallery.threeD.modelViewer.label')}
            description={t('gallery.threeD.modelViewer.description')}
            source={lamp}
          />
        </Specimen>
        <Specimen caption={t('gallery.threeD.modelViewer.refusedCaption')}>
          <ModelViewer
            label={t('gallery.threeD.modelViewer.refusedLabel')}
            source={refused}
            limits={{ maxTriangles: 100 }}
            size="sm"
          />
        </Specimen>
        <Specimen caption={t('gallery.threeD.scene3DFallback.caption')}>
          <Grid minColumn="sm" gap="4">
            <Scene3DFallback reason="unavailable" />
            <Scene3DFallback reason="lost" onRetry={() => undefined} />
            <Scene3DFallback reason="failed" onRetry={() => undefined} />
          </Grid>
        </Specimen>
        <Specimen caption={t('gallery.threeD.modelLoadProgress.caption')}>
          <Stack gap="4">
            <ModelLoadProgress stage="download" loaded={1_200_000} total={4_800_000} />
            <ModelLoadProgress stage="download" />
            <ModelLoadProgress stage="prepare" />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.threeD.modelStats.caption')}>
          <ModelStats stats={SAMPLE_STATS} />
        </Specimen>
        <Specimen caption={t('gallery.threeD.modelNotice.caption')}>
          <Grid minColumn="sm" gap="4">
            <ModelNotice kind="tooLarge" />
            <ModelNotice kind="external" />
            <ModelNotice kind="failed" onRetry={() => undefined} />
          </Grid>
        </Specimen>
        {/* @gen:specimens:three-d */}
      </Stack>
    </GallerySection>
  );
}
