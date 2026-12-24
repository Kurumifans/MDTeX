// Build a display-only MathML tree. The original OMML stays in document.xml.
function make(tag: string, ...parts: (MathMLElement | string)[]) {
  const el = document.createElementNS('http://www.w3.org/1998/Math/MathML', tag)
  el.append(...parts)
  return el
}
function expression(el: Element): MathMLElement {
  const type = el.localName
  const elements = Array.from(el.children)
  const children = (key: string) => elements.filter((c) => c.localName === key)
  const part = (key: string) => make('mrow', ...children(key).map(expression))
  const prop = (key: string, def: string) =>
    Array.from(children(type + 'Pr')[0]?.children ?? [])
      .find((e) => e.localName === key)
      ?.getAttribute('m:val') ?? def
  const row = () => make('mrow', ...elements.filter((c) => !c.localName.endsWith('Pr')).map(expression))
  switch (type) {
    case 't': {
      const text = el.textContent ?? ''
      return make(
        /^[0-9.]+$/.test(text)
          ? 'mn'
          : /^\p{L}$/u.test(text)
            ? 'mi'
            : /^[^\p{L}\p{N}\s]+$/u.test(text)
              ? 'mo'
              : 'mtext',
        text,
      )
    }
    case 'sSup':
      return make('msup', part('e'), part('sup'))
    case 'sSub':
      return make('msub', part('e'), part('sub'))
    case 'sSubSup':
      return make('msubsup', part('e'), part('sub'), part('sup'))
    case 'f': {
      const frac = make('mfrac', part('num'), part('den'))
      if (prop('type', 'bar') === 'noBar') frac.setAttribute('linethickness', '0')
      return frac
    }
    case 'rad':
      return children('deg')[0]?.textContent
        ? make('mroot', part('e'), part('deg'))
        : make('msqrt', part('e'))
    case 'nary':
      return make(
        'mrow',
        make(
          prop('limLoc', '') === 'undOvr' ? 'munderover' : 'msubsup',
          make('mo', prop('chr', '∫')),
          part('sub'),
          part('sup'),
        ),
        part('e'),
      )
    case 'limLow':
    case 'limUpp':
      return make(type === 'limLow' ? 'munder' : 'mover', part('e'), part('lim'))
    case 'bar':
    case 'acc':
      return make(
        prop('pos', '') === 'bot' ? 'munder' : 'mover',
        part('e'),
        make('mo', prop('chr', type === 'bar' ? '¯' : '̂')),
      )
    case 'd':
      return make(
        'mrow',
        make('mo', prop('begChr', '(')),
        ...children('e').flatMap((c, i) =>
          i ? [make('mo', prop('sepChr', '|')), expression(c)] : [expression(c)],
        ),
        make('mo', prop('endChr', ')')),
      )
    case 'm':
      return make('mtable', ...children('mr').map(expression))
    case 'mr':
      return make('mtr', ...children('e').map((c) => make('mtd', expression(c))))
    case 'eqArr':
      return make('mtable', ...children('e').map((c) => make('mtr', make('mtd', expression(c)))))
    default:
      return row()
  }
}
export function wordFormula(el: Element) {
  const node = make('math', expression(el))
  if (el.localName === 'oMathPara') node.setAttribute('display', 'block')
  return node
}
