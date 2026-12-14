import { describe, expect, it } from 'vitest';
import { previewFileText } from '../../src/preview-file';

describe('new preview file', () => {
  it("lists the component's props: required ones with a value, optional ones commented out", () => {
    const text = previewFileText('FramePlayer', [
      { name: 'frames', type: 'array', required: true },
      { name: 'title', type: 'string', required: true },
      { name: 'fps', type: 'number', required: false },
      { name: 'on-click', type: 'function', required: false },
    ]);
    expect(text).toContain('// Props of FramePlayer in the component preview.');
    expect(text).toContain(
      [
        'export default {',
        '    frames: [],',
        "    title: 'title',",
        '    // fps: 1,',
        "    // 'on-click': () => {},",
        "    // $slots: { default: 'Text' },",
        '};',
      ].join('\n'),
    );
  });

  it('still writes a variant for a component without props', () => {
    expect(previewFileText('Logo', [])).toContain(
      "export default {\n    // $slots: { default: 'Text' },\n};",
    );
  });
});
