const nasa = [
  ['从轨道看地球', 2013, 'GSFC_20140421_EarthOrbit_m11525'],
  ['从轨道看地球', 2019, 'GSFC_20190419_Earth_m13188_Orbit'],
  ['向月球进发', 2019, 'NHQ_2019_0311_Go Forward to the Moon'],
  ['太阳会燃尽吗', 2025, 'Will the Sun Ever Burn Out'],
  ['火星直升机准备起飞', 2019, 'JPL-20190606-TECHf-0001-Mars Chopper Ready for a Spin on Mars'],
];
function collection(id, name, category, entries) {
  const items = entries.map(([name, year, key, url, group, poster]) => ({
    name,
    year: String(year),
    key,
    group,
    poster,
    kind: 'video',
    category,
    aggregate: 'cms',
    episodes: [{ name: '正片', lines: [{ url }] }],
  }));
  return {
    id,
    name,
    type: 'collection',
    profiles: ['home'],
    origins: new Set(items.map((i) => new URL(i.episodes[0].lines[0].url).origin)),
    browse: async (q = '', page = 1) => ({
      items: page === 1 ? items.filter((i) => i.name.includes(q)) : [],
      hasMore: false,
    }),
  };
}
export const collections = [
  collection('open-animation', 'Blender Foundation · 开放动画', '电影', [
    [
      '大雄兔',
      2008,
      'bunny',
      'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
      'Big Buck Bunny · Blender Foundation · CC BY 3.0 · peach.blender.org · Mux HLS',
    ],
  ]),
  collection(
    'open-space',
    'NASA · 太空短片',
    '纪录片',
    nasa.map(([name, year, id]) => {
      const path =
        'https://images-assets.nasa.gov/video/' + encodeURIComponent(id) + '/' + encodeURIComponent(id);
      return [name, year, id, path + '~medium.mp4', 'NASA · ' + id, path + '~thumb.jpg'];
    }),
  ),
];
