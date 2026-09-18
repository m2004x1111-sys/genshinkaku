// 首页轮播：4000 毫秒 = 4 秒，设为 0 可关闭自动切换。
export const homeCarousel = {
  interval: 4000,
  aspectRatio: '16 / 9', // 改成 '21 / 9' 会更扁，'4 / 3' 会更高。
  objectFit: 'cover', // cover 铺满并裁剪；contain 完整显示图片。
}

// 将图片放入此目录，自动按文件名排序，例如 01.jpg、02.jpg、03.jpg。
const images = import.meta.glob(
  '../assets/home-carousel/*.{jpg,jpeg,png,webp,gif,avif,svg,JPG,JPEG,PNG,WEBP,GIF,AVIF,SVG}',
  { eager: true, query: '?url', import: 'default' },
)

const imageSlides = Object.entries(images)
  .sort(([a], [b]) => a.localeCompare(b, 'zh-CN', { numeric: true }))
  .map(([path, src]) => ({
    src,
    alt: path.split('/').pop().replace(/\.[^.]+$/, ''),
  }))

// 尚未放入图片时显示三张占位卡片，放入图片后占位卡片自动消失。
export const homeSlides = imageSlides.length ? imageSlides : [
  { src: '', alt: '轮播示例 01', demo: true },
  { src: '', alt: '轮播示例 02', demo: true },
  { src: '', alt: '轮播示例 03', demo: true },
]
