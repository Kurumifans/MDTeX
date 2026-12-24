type RGB = [number, number, number]
const BASE: Record<string, RGB> = {
  black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0],
  green: [0, 255, 0], blue: [0, 0, 255], cyan: [0, 255, 255],
  magenta: [255, 0, 255], yellow: [255, 255, 0], gray: [128, 128, 128],
  darkgray: [64, 64, 64], lightgray: [191, 191, 191],
  brown: [191, 128, 64], lime: [191, 255, 0], olive: [128, 128, 0],
  orange: [255, 128, 0], pink: [255, 191, 191], purple: [191, 0, 64],
  teal: [0, 128, 128], violet: [128, 0, 128],
}

export class TexColors {
  private names = new Map(Object.entries(BASE))

  constructor(preamble: string) {
    for (const match of preamble.matchAll(/\\(definecolor|providecolor)\s*\{([^{}]+)\}\s*\{([^{}]+)\}\s*\{([^{}]+)\}|\\colorlet\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g)) {
      const name = (match[2] ?? match[5]).trim()
      const value = match[5] ? this.resolve(match[6]) : this.resolve(match[4], match[3])
      if (value && (match[1] !== 'providecolor' || !this.names.has(name))) this.names.set(name, value)
    }
  }

  private resolve(spec: string, model?: string): RGB | null {
    spec = spec.trim()
    if (model) {
      model = model.trim()
      if (model === 'HTML') return /^[0-9a-f]{6}$/i.test(spec)
        ? [0, 2, 4].map(i => parseInt(spec.slice(i, i + 2), 16)) as RGB : null
      const values = spec.split(',').map(value => value.trim() === '' ? NaN : Number(value))
      const max = model === 'RGB' ? 255 : 1
      if (!values.every(value => Number.isFinite(value) && value >= 0 && value <= max)) return null
      if (model === 'gray' && values.length === 1) return [values[0] * 255, values[0] * 255, values[0] * 255]
      if ((model === 'rgb' || model === 'RGB') && values.length === 3) return values.map(value => value * 255 / max) as RGB
      return null
    }
    const parts = spec.split('!').map(value => value.trim())
    let color = this.names.get(parts[0])
    if (!color) return null
    for (let i = 1; i < parts.length; i += 2) {
      const amount = parts[i] === '' ? NaN : Number(parts[i])
      const other = this.names.get(parts[i + 1] || 'white')
      if (!other || !Number.isFinite(amount) || amount < 0 || amount > 100) return null
      color = color.map((value, channel) => value * amount / 100 + other[channel] * (1 - amount / 100)) as RGB
    }
    return color
  }

  css(spec: string, model?: string): string | null {
    const rgb = this.resolve(spec, model)
    return rgb ? '#' + rgb.map(value => Math.round(value).toString(16).padStart(2, '0')).join('') : null
  }

  math(source: string, macroBody = false): string {
    return source.replace(/\\(textcolor|color)\s*(?:\[([^\]]+)\]\s*)?\{([^{}]+)\}/g,
      (original, command: string, model: string | undefined, spec: string) => {
        const css = this.css(spec, model)
        return css ? `\\${command}{${macroBody ? '#' + css : css}}` : original
      })
  }
}
