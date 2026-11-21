// 古地理纹理清单：用户提供的 15 幅等距圆柱复原图（EPSG:4326、2:1，古→今）；统一重投影->Web Mercator 无缝。
// ma：沿用素材标签与匹配键，不保证精确复原，也不代表整个时期；t0000 特例见 note。
// 2026-11-20 为新解释层核验日期，不是原图拍摄日期；AI 复原没有古代实拍日期。
import sourceCatalog from './data/sources.json' with { type: 'json' };
export const TEXTURES = [
  {
    ma: 0,
    url: 'paleo/t0000.jpg',
    label: '第四纪代表性冰期画面（非当代实测）',
    note: '依据本任务提供的原图大片冰盖判读，标为第四纪代表性冰期复原，不是0Ma当代海岸或今日实测。ma: 0 与 t0000 路径仅沿用原匹配键，不据此指定精确冰期年代。',
    interpretationVerifiedAt: '2026-11-20'
  },
  { ma: 15, url: 'paleo/t0015.jpg' },
  { ma: 45, url: 'paleo/t0045.jpg' },
  { ma: 100, url: 'paleo/t0100.jpg' },
  { ma: 170, url: 'paleo/t0170.jpg' },
  { ma: 225, url: 'paleo/t0225.jpg' },
  { ma: 270, url: 'paleo/t0270.jpg' },
  { ma: 330, url: 'paleo/t0330.jpg' },
  { ma: 390, url: 'paleo/t0390.jpg' },
  { ma: 430, url: 'paleo/t0430.jpg' },
  { ma: 460, url: 'paleo/t0460.jpg' },
  { ma: 500, url: 'paleo/t0500.jpg' },
  { ma: 1000, url: 'paleo/t1000.jpg' }
];

// 15 期均为 AI 生成科学复原示意（界面明示）；冥古宙/太古宙为理论模型复原
export const ART_TEXTURES = {
  hadean: 'paleo/art-hadean.jpg',
  archean: 'paleo/art-archean.jpg'
};

export const PALEO_ATTRIBUTION = '古地理底图：基于 PALEOMAP / Blakey / GPlates 等学术资料的 AI 生成科学复原 · 教学演示用途';

// 完整说明（用于"关于"面板）
export const PALEO_CITATION = '古地理底图为用户提供的 15 幅 AI 生成科学复原等距圆柱贴图，属教学示意而非实测地图，更不是古代卫星照片。原稿列出的参考机构与视觉来源保留如下，但本次未获逐图输入资料、参数或制作记录，不能将这些机构理解为原图逐项认证者：\n· 板块与古地理参考：Scotese 的 PALEOMAP 项目、Blakey 的 DeepTime Maps、GPlates / EarthByte；相关研究可作为重建方法背景，不等于每幅 AI 图的大陆轮廓、碰撞位置或陆缘浅海已经逐项核验。\n· 前寒武纪理论主题：冥古宙岩浆海与后期重轰炸、太古宙微陆块与富铁海洋、元古宙"雪球地球"与罗迪尼亚；这些主题来自原稿，不表示它们在一个时间片同时存在或模型已无争议。冥古宙/太古宙保留理论模型复原口径。\n· 古气候与古生态参考：原稿列有志留纪陆缘植被、泥盆纪绿化、石炭纪煤沼与冈瓦纳冰川、二叠—三叠纪红层沙漠、侏罗—白垩纪温室主题，以及冰碛岩、煤层、蒸发岩、红层等线索；这是参考方向清单，不是逐图完成沉积证据校验的证明。\n· 视觉参考：NASA 蓝色弹珠 / Landsat 的色彩与光影风格，仅用于模拟卫星视角，不能赋予 AI 复原实测属性。\n源图为 2:1 等距圆柱投影（EPSG:4326），重投影到 Web Mercator；投影转换与无缝贴合是显示处理，不增加古地理证据。生物复原图另见各图原署名与许可（Wikimedia Commons），均保留。\n新解释层核验日期：2026-11-20（非拍摄日期）。元古宙配图按素材标签对应约1000Ma的代表性复原，不代表整个元古宙；t0000 保留 ma: 0 与路径用于匹配，但按本任务提供的大片冰盖画面判读说明为第四纪代表性冰期画面，不是0Ma当代海岸或今日实测。EarthByte PaleoDEM 资料仅支持重建属于估计模型这一方法边界，不认证本组原图。';

export const PALEO_META = {
  interpretationVerifiedAt: '2026-11-20',
  note: 'AI辅助整理的图像阅读指南/依据原稿与列示资料，非新增实测。原图机构名单是原稿参考声明，非逐幅制作来源或认证；年代沿用标签，所有解释日期均不是拍摄日期。',
  sources: sourceCatalog.paleogeography
};