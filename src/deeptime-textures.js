// 古地理纹理清单：用户提供的 15 幅等距圆柱复原图（EPSG:4326、2:1，古→今）；统一重投影->Web Mercator 无缝。
// ma：纹理代表的年代（Ma）；每个纪元精确对应一幅时间片。
export const TEXTURES = [
  { ma: 0, url: 'paleo/t0000.jpg' },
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
export const PALEO_CITATION = '古地理底图为 15 幅 AI 生成的科学复原等距圆柱贴图（按地质年代从古至今排列），属科学复原示意而非实测地图，教学演示用途。复原参考：\n· 板块与古地理重构：Scotese 的 PALEOMAP 项目、Blakey 的 DeepTime Maps、GPlates / EarthByte 板块重建数据，约束大陆轮廓、碰撞与开裂位置及陆缘浅海；\n· 前寒武纪理论模型：冥古宙岩浆海与后期重轰炸、太古宙微陆块与富铁海洋、元古宙"雪球地球"与罗迪尼亚超大陆（冥古宙/太古宙为理论模型复原，界面已明示）；\n· 古气候与古生态：植被演化时间线（志留纪陆缘植被→泥盆纪绿化→石炭纪煤沼与冈瓦纳冰川→二叠—三叠纪红层沙漠→侏罗—白垩纪温室无冰），并以冰碛岩/煤层/蒸发岩/红层等沉积证据约束冰盖与干旱带；\n· 视觉标准：色彩与光影以 NASA 蓝色弹珠 / Landsat 卫星影像为标准，呈现真实卫星视角。\n源图统一为 2:1 等距圆柱投影（EPSG:4326）原图（用户提供的 AI 生成科学复原示意），直接重投影：左右无缝环绕、极帽平滑，重投影到 Web Mercator 球面无缝贴合。生物复原图另见各图署名（Wikimedia Commons）。';