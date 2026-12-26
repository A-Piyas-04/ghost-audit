// Static source analysis with ts-morph. Indexes JSX controls in owned TSX files
// and follows each click binding up to MAX_DEPTH calls, looking for effect sinks.
// It knows nothing about any particular fixture.
import path from 'node:path'
import {
  Node,
  Project,
  SyntaxKind,
  type ArrowFunction,
  type CallExpression,
  type FunctionDeclaration,
  type FunctionExpression,
  type JsxAttribute,
  type JsxOpeningElement,
  type JsxSelfClosingElement,
  type MethodDeclaration,
  type SourceFile,
} from 'ts-morph'
import type { ChainStep, StaticKind } from '../model.ts'

export const MAX_DEPTH = 3

export interface SourceControl {
  file: string
  line: number
  tag: string
  role: string | null
  testId: string | null
  label: string | null
  kind: StaticKind
  kindReason: string
  chain: ChainStep[]
  guarded: boolean
}

export interface SourceIndex {
  root: string
  files: string[]
  controls: SourceControl[]
  /** Route path → files transitively imported by its page and layouts. */
  routeScopes: Map<string, Set<string>>
}

type FnNode = ArrowFunction | FunctionExpression | FunctionDeclaration | MethodDeclaration
type JsxEl = JsxOpeningElement | JsxSelfClosingElement

const EXCLUDED_DIR = /(^|\/)(node_modules|\.next[^/]*|dist|build|out|coverage|__tests__|tests?)(\/|$)/
const EXCLUDED_FILE = /(\.test\.|\.spec\.|\.d\.ts$|next-env\.d\.ts$)/

export function isOwnedSource(rel: string): boolean {
  return /\.(tsx?|jsx?)$/.test(rel) && !EXCLUDED_DIR.test(rel) && !EXCLUDED_FILE.test(rel)
}

const PURE_GLOBALS = new Set(['JSON', 'Math', 'Number', 'String', 'Boolean', 'Object', 'Array', 'Date', 'Promise', 'encodeURIComponent', 'parseInt', 'parseFloat'])
const PURE_METHODS = new Set([
  'map', 'filter', 'find', 'findIndex', 'some', 'every', 'reduce', 'slice', 'concat', 'includes', 'indexOf', 'join',
  'split', 'trim', 'toLowerCase', 'toUpperCase', 'replace', 'replaceAll', 'toString', 'toFixed', 'keys', 'values',
  'entries', 'json', 'text', 'then', 'catch', 'finally', 'startsWith', 'endsWith', 'padStart', 'at', 'sort', 'flat',
  'flatMap', 'toISOString', 'getTime', 'has', 'get',
])
const TIMERS = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask', 'clearTimeout', 'clearInterval'])
const ROUTER_METHODS = new Set(['push', 'replace', 'back', 'forward', 'refresh'])

interface WalkState {
  sinks: ChainStep[]
  setters: ChainStep[]
  unknown: string[]
  steps: ChainStep[]
  guards: ChainStep[]
  visited: Set<Node>
  effects: number
}

export class SourceAnalyzer {
  private project: Project
  constructor(private root: string) {
    this.project = new Project({
      compilerOptions: { jsx: 4 /* ReactJSX */, allowJs: true, resolveJsonModule: true, strict: false, skipLibCheck: true },
      skipAddingFilesFromTsConfig: true,
      skipFileDependencyResolution: true,
    })
  }

  rel(file: string): string {
    return path.relative(this.root, file).split(path.sep).join('/')
  }

  index(): SourceIndex {
    const posixRoot = this.root.split(path.sep).join('/')
    this.project.addSourceFilesAtPaths([`${posixRoot}/**/*.{ts,tsx,js,jsx}`, `!${posixRoot}/**/node_modules/**`, `!${posixRoot}/**/.next*/**`])
    for (const sf of this.project.getSourceFiles()) {
      if (!isOwnedSource(this.rel(sf.getFilePath()))) this.project.removeSourceFile(sf)
    }
    this.project.resolveSourceFileDependencies()
    const owned = this.project.getSourceFiles().filter(sf => isOwnedSource(this.rel(sf.getFilePath())) && !sf.getFilePath().includes('/node_modules/'))
    const controls: SourceControl[] = []
    for (const sf of owned) {
      if (!sf.getFilePath().endsWith('x')) continue
      for (const el of [...sf.getDescendantsOfKind(SyntaxKind.JsxOpeningElement), ...sf.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement)]) {
        const c = this.control(el)
        if (c) controls.push(c)
      }
    }
    return { root: this.root, files: owned.map(sf => this.rel(sf.getFilePath())).sort(), controls, routeScopes: this.routeScopes(owned) }
  }

  // ---------------------------------------------------------------- routes
  private routeScopes(files: SourceFile[]): Map<string, Set<string>> {
    const scopes = new Map<string, Set<string>>()
    const byRel = new Map(files.map(sf => [this.rel(sf.getFilePath()), sf]))
    for (const [rel, sf] of byRel) {
      const m = rel.match(/^(?:src\/)?app\/(.*?)\/?page\.(tsx|jsx|ts|js)$/)
      if (!m) continue
      const segs = m[1].split('/').filter(Boolean).filter(s => !/^\(.*\)$/.test(s))
      const route = '/' + segs.join('/')
      const scope = new Set<string>()
      const queue = [sf]
      // page plus every layout on the way down
      const dirs = rel.split('/').slice(0, -1)
      for (let i = 0; i <= dirs.length; i++) {
        for (const ext of ['tsx', 'jsx', 'ts', 'js']) {
          const lay = byRel.get([...dirs.slice(0, i), `layout.${ext}`].join('/'))
          if (lay) queue.push(lay)
        }
      }
      while (queue.length) {
        const cur = queue.pop()!
        const r = this.rel(cur.getFilePath())
        if (scope.has(r)) continue
        scope.add(r)
        for (const imp of cur.getImportDeclarations()) {
          const target = imp.getModuleSpecifierSourceFile()
          if (target && byRel.has(this.rel(target.getFilePath()))) queue.push(target)
        }
      }
      scopes.set(route, scope)
    }
    return scopes
  }

  // -------------------------------------------------------------- controls
  private control(el: JsxEl): SourceControl | null {
    const tag = el.getTagNameNode().getText()
    const attrs = this.attrs(el)
    const roleAttr = literal(attrs.get('role'))
    const hasClick = attrs.has('onClick')
    const isLink = tag === 'a' || tag === 'Link'
    const typeAttr = literal(attrs.get('type'))
    let role: string | null = null
    if (tag === 'button' || (tag === 'input' && ['button', 'submit', 'reset'].includes(typeAttr ?? ''))) role = 'button'
    else if (isLink && attrs.has('href')) role = 'link'
    if (roleAttr) role = roleAttr
    const isComponent = /^[A-Z]/.test(tag) && tag !== 'Link'
    if (!role && !hasClick && !(isComponent && attrs.has('data-testid'))) return null
    if (role && !['button', 'link'].includes(role) && !hasClick) return null

    const file = this.rel(el.getSourceFile().getFilePath())
    const line = el.getStartLineNumber()
    const testId = literal(attrs.get('data-testid'))
    const label = literal(attrs.get('aria-label')) ?? this.staticText(el)
    const base = { file, line, tag, role, testId, label }
    const at = (text: string, kind: ChainStep['kind'] = 'binding', note?: string): ChainStep => ({ kind, file, line, text: clip(text), note })

    if (el.getAttributes().some(a => Node.isJsxSpreadAttribute(a))) {
      if (!hasClick) return { ...base, kind: 'UNRESOLVED', kindReason: 'Spread props may supply a handler.', chain: [at(`<${tag} {...props}>`, 'stop', 'spread props')], guarded: false }
    }
    const click = attrs.get('onClick')
    if (click) return { ...base, ...this.classifyBinding(click) }

    if (isLink && attrs.has('href')) {
      return { ...base, kind: 'REACHES_SINK', kindReason: 'Native link: the browser navigates to its href.', chain: [at(attrs.get('href')!.getText(), 'native', 'native link navigation')], guarded: false }
    }
    const form = el.getFirstAncestor(a => (Node.isJsxElement(a) && a.getOpeningElement().getTagNameNode().getText() === 'form'))
    if (form && (tag === 'button' || tag === 'input') && (typeAttr === null || typeAttr === 'submit')) {
      return { ...base, kind: 'REACHES_SINK', kindReason: 'Submit control inside a form: native form submission.', chain: [at(`<${tag}${typeAttr ? ` type="${typeAttr}"` : ''}> in <form>`, 'native', 'native form submission')], guarded: false }
    }
    if (el.getFirstAncestor(a => Node.isJsxElement(a) && a.getOpeningElement().getTagNameNode().getText() === 'label')) {
      return { ...base, kind: 'UNRESOLVED', kindReason: 'Inside a label: the click may toggle the labelled input by default.', chain: [at(`<${tag}> in <label>`, 'stop', 'native label default')], guarded: false }
    }
    if (tag === 'summary') {
      return { ...base, kind: 'UNRESOLVED', kindReason: 'Summary element toggles its details by default.', chain: [at('<summary>', 'stop', 'native toggle')], guarded: false }
    }
    const delegated = el.getAncestors().find(a => (Node.isJsxElement(a) && this.attrs(a.getOpeningElement()).has('onClick')))
    if (delegated) {
      return { ...base, kind: 'UNRESOLVED', kindReason: 'An ancestor element has a click handler that may receive this click.', chain: [at(`<${tag}> inside a clickable ancestor`, 'stop', 'delegated handler')], guarded: false }
    }
    if (isComponent) {
      return { ...base, kind: 'UNRESOLVED', kindReason: `Component <${tag}> may bind events internally.`, chain: [at(`<${tag}>`, 'stop', 'component without visible binding')], guarded: false }
    }
    return { ...base, kind: 'NO_HANDLER', kindReason: 'No click binding, native link, form submission, label or toggle default applies.', chain: [at(el.getText().split('\n')[0], 'binding', 'no onClick binding')], guarded: false }
  }


  private attrs(el: JsxEl): Map<string, JsxAttribute> {
    const m = new Map<string, JsxAttribute>()
    for (const a of el.getAttributes()) if (Node.isJsxAttribute(a)) m.set(a.getNameNode().getText(), a)
    return m
  }

  private staticText(el: JsxEl): string | null {
    if (Node.isJsxSelfClosingElement(el)) return null
    const parent = el.getParent()
    if (!Node.isJsxElement(parent)) return null
    let text = ''
    for (const child of parent.getJsxChildren()) {
      if (Node.isJsxText(child)) text += child.getText()
      else if (Node.isJsxExpression(child)) {
        const e = child.getExpression()
        if (!e) continue
        if (Node.isStringLiteral(e) || Node.isNoSubstitutionTemplateLiteral(e)) text += e.getLiteralText()
        else return null
      } else return null
    }
    const norm = text.replace(/\s+/g, ' ').trim()
    return norm || null
  }

  // --------------------------------------------------------------- binding
  private classifyBinding(attr: JsxAttribute): { kind: StaticKind; kindReason: string; chain: ChainStep[]; guarded: boolean } {
    const file = this.rel(attr.getSourceFile().getFilePath())
    const bindStep: ChainStep = { kind: 'binding', file, line: attr.getStartLineNumber(), text: clip(attr.getText()) }
    const init = attr.getInitializer()
    const expr = init && Node.isJsxExpression(init) ? init.getExpression() : undefined
    if (!expr) return { kind: 'UNRESOLVED', kindReason: 'onClick has no expression.', chain: [bindStep], guarded: false }
    const st: WalkState = { sinks: [], setters: [], unknown: [], steps: [bindStep], guards: [], visited: new Set(), effects: 0 }
    this.walkCallable(expr, st, 0)
    return this.finish(st)
  }

  private finish(st: WalkState): { kind: StaticKind; kindReason: string; chain: ChainStep[]; guarded: boolean } {
    const chain = [...st.steps]
    if (st.sinks.length) {
      const first = st.sinks[0]
      const guardNote = st.guards.length ? ` A guard at line ${st.guards[0].line} may return before it runs.` : ''
      return { kind: 'REACHES_SINK', kindReason: `Reachable ${first.note ?? 'sink'} syntax at ${first.file}:${first.line}.${guardNote}`, chain, guarded: st.guards.length > 0 }
    }
    if (st.unknown.length) return { kind: 'UNRESOLVED', kindReason: `Cannot follow: ${[...new Set(st.unknown)].slice(0, 3).join('; ')}.`, chain, guarded: false }
    if (st.setters.length) return { kind: 'LOCAL_ONLY', kindReason: 'Only React state setters are reachable.', chain, guarded: false }
    return { kind: 'EMPTY', kindReason: 'The handler is empty or only logs / prevents default.', chain, guarded: false }
  }

  private step(node: Node, kind: ChainStep['kind'], note?: string, text?: string): ChainStep {
    return { kind, file: this.rel(node.getSourceFile().getFilePath()), line: node.getStartLineNumber(), text: clip(text ?? node.getText()), note }
  }

  /** expr is something used as a callback: a function, an identifier, a member access, … */
  private walkCallable(expr: Node, st: WalkState, depth: number): void {
    if (Node.isParenthesizedExpression(expr)) return this.walkCallable(expr.getExpression(), st, depth)
    if (Node.isArrowFunction(expr) || Node.isFunctionExpression(expr)) return this.walkFunction(expr, st, depth)
    if (Node.isIdentifier(expr) || Node.isPropertyAccessExpression(expr)) {
      const fn = this.resolveFunction(expr, st)
      if (fn === 'prop') {
        st.unknown.push(`callback "${expr.getText()}" is supplied through a prop`)
        st.steps.push(this.step(expr, 'stop', 'callback supplied through a prop; not followed'))
        return
      }
      if (fn === 'setter') {
        st.setters.push(this.step(expr, 'setter'))
        st.steps.push(this.step(expr, 'setter', 'React state setter'))
        return
      }
      if (!fn) {
        st.unknown.push(`"${expr.getText()}" does not resolve to a local function`)
        st.steps.push(this.step(expr, 'stop', 'unresolved reference'))
        return
      }
      if (depth >= MAX_DEPTH) {
        st.unknown.push('call depth limit reached')
        st.steps.push(this.step(fn, 'stop', `depth limit ${MAX_DEPTH}`, fnName(fn)))
        return
      }
      st.steps.push(this.step(fn, 'function', undefined, `${fnName(fn)}()`))
      return this.walkFunction(fn, st, depth + 1)
    }
    if (Node.isCallExpression(expr)) {
      // onClick={makeHandler(x)} — the result is dynamic
      st.unknown.push(`handler is produced dynamically by ${clip(expr.getExpression().getText(), 40)}`)
      st.steps.push(this.step(expr, 'stop', 'dynamic handler'))
      return
    }
    st.unknown.push(`dynamic handler expression ${clip(expr.getText(), 40)}`)
    st.steps.push(this.step(expr, 'stop', 'dynamic handler'))
  }

  private walkFunction(fn: FnNode, st: WalkState, depth: number): void {
    if (st.visited.has(fn)) {
      st.steps.push(this.step(fn, 'stop', 'cycle: already followed', fnName(fn)))
      return
    }
    st.visited.add(fn)
    const body = fn.getBody()
    if (!body) return
    if (!Node.isBlock(body)) {
      this.walkExpressionTree(body, st, depth, fn)
      return
    }
    const pending: { step: ChainStep; at: number }[] = []
    for (const stmt of body.getStatements()) {
      if (Node.isIfStatement(stmt) && containsEarlyExit(stmt.getThenStatement())) {
        pending.push({ step: this.step(stmt, 'guard', 'early return; may prevent the rest of the handler', `if (${stmt.getExpression().getText()}) return`), at: st.steps.length })
        continue
      }
      if (Node.isThrowStatement(stmt)) st.unknown.push('handler throws')
      const before = st.sinks.length
      this.walkExpressionTree(stmt, st, depth, fn)
      if (st.sinks.length > before && pending.length) {
        // show each guard where it sits, before the reachable sink
        for (const g of [...pending].reverse()) st.steps.splice(g.at, 0, g.step)
        st.guards.push(...pending.map(g => g.step))
        pending.length = 0
      }
    }
  }

  private walkExpressionTree(root: Node, st: WalkState, depth: number, owner: FnNode): void {
    const visit = (node: Node) => {
      if (node !== root && (Node.isArrowFunction(node) || Node.isFunctionExpression(node))) {
        // nested callbacks (timers, promise handlers) are reachable syntax
        this.walkFunction(node, st, depth)
        return
      }
      if (Node.isThrowStatement(node) && node !== root) st.unknown.push('handler throws')
      if (Node.isCallExpression(node)) this.classifyCall(node, st, depth)
      else if (Node.isBinaryExpression(node) && node.getOperatorToken().getKind() === SyntaxKind.EqualsToken) {
        const left = node.getLeft().getText().replace(/\s/g, '')
        if (/^(window\.)?location(\.href)?$/.test(left)) this.sink(node, st, 'location assignment')
        else if (!/\.current$/.test(left)) st.unknown.push(`assignment to ${clip(left, 30)}`)
        else st.unknown.push(`ref write ${clip(left, 30)}`)
      } else if (Node.isBinaryExpression(node) && /^[+\-*]=$/.test(node.getOperatorToken().getText())) {
        st.unknown.push(`compound assignment to ${clip(node.getLeft().getText(), 30)}`)
      } else if (Node.isPostfixUnaryExpression(node) || Node.isPrefixUnaryExpression(node)) {
        const op = node.getOperatorToken()
        if (op === SyntaxKind.PlusPlusToken || op === SyntaxKind.MinusMinusToken) st.unknown.push('increment of outer state')
      }
      node.forEachChild(visit)
    }
    void owner
    visit(root)
  }

  private sink(node: Node, st: WalkState, what: string) {
    const s = this.step(node, 'sink', what)
    st.sinks.push(s)
    st.steps.push(s)
  }

  private classifyCall(call: CallExpression, st: WalkState, depth: number): void {
    const callee = call.getExpression()
    const text = callee.getText().replace(/\s/g, '')
    const root = text.split(/[.(\[]/)[0]
    // network
    if (Node.isIdentifier(callee) && text === 'fetch' && !this.isLocallyDeclared(callee)) return this.sink(call, st, 'fetch request')
    if (root === 'axios') return this.sink(call, st, 'axios request')
    if (root === 'supabase' || /^supabase\./.test(text)) return this.sink(call, st, 'Supabase call')
    // navigation
    if (Node.isPropertyAccessExpression(callee)) {
      const name = callee.getName()
      const objText = callee.getExpression().getText()
      if (ROUTER_METHODS.has(name) && this.isRouter(callee.getExpression())) return this.sink(call, st, 'router navigation')
      if (/^(window\.)?location$/.test(objText) && ['assign', 'replace', 'reload'].includes(name)) return this.sink(call, st, 'location navigation')
      if (objText === 'window' && name === 'open') return this.sink(call, st, 'window.open')
      if (['submit', 'requestSubmit'].includes(name)) return this.sink(call, st, 'form submission')
      if (objText === 'console' || ['preventDefault', 'stopPropagation'].includes(name)) return
      if (PURE_GLOBALS.has(objText.split('.')[0]) || PURE_METHODS.has(name)) return
      const fn = this.resolveFunction(callee, st)
      if (fn && fn !== 'prop' && fn !== 'setter') return this.followCall(call, fn, st, depth)
      st.unknown.push(`unknown call ${clip(text, 40)}()`)
      return
    }
    if (Node.isIdentifier(callee)) {
      if (text === 'redirect' || text === 'permanentRedirect') return this.sink(call, st, 'router navigation')
      if (TIMERS.has(text) || PURE_GLOBALS.has(text)) return
      if (this.isServerAction(callee)) return this.sink(call, st, 'server action')
      const fn = this.resolveFunction(callee, st)
      if (fn === 'setter') {
        const s = this.step(call, 'setter', 'React state setter')
        st.setters.push(s)
        st.steps.push(s)
        return
      }
      if (fn === 'prop') {
        st.unknown.push(`calls prop callback ${text}()`)
        st.steps.push(this.step(call, 'stop', 'prop callback; not followed'))
        return
      }
      if (fn) return this.followCall(call, fn, st, depth)
      st.unknown.push(`unknown call ${clip(text, 40)}()`)
      return
    }
    st.unknown.push(`dynamic call ${clip(text, 40)}`)
  }

  private followCall(call: CallExpression, fn: FnNode, st: WalkState, depth: number) {
    if (depth >= MAX_DEPTH) {
      st.unknown.push('call depth limit reached')
      st.steps.push(this.step(call, 'stop', `depth limit ${MAX_DEPTH}`))
      return
    }
    st.steps.push(this.step(call, 'call', `follows ${fnName(fn)}`))
    this.walkFunction(fn, st, depth + 1)
  }

  private isLocallyDeclared(id: Node): boolean {
    const sym = id.getSymbol()
    return !!sym?.getDeclarations().some(d => !d.getSourceFile().isDeclarationFile() && !d.getSourceFile().getFilePath().includes('/node_modules/'))
  }

  private isRouter(obj: Node): boolean {
    if (!Node.isIdentifier(obj)) return false
    for (const d of obj.getSymbol()?.getDeclarations() ?? []) {
      if (Node.isVariableDeclaration(d)) {
        const init = d.getInitializer()
        if (init && Node.isCallExpression(init) && init.getExpression().getText() === 'useRouter') return true
      }
    }
    return false
  }

  private isServerAction(id: Node): boolean {
    const sym = id.getSymbol()
    const target = sym?.getAliasedSymbol() ?? sym
    for (const d of target?.getDeclarations() ?? []) {
      const sf = d.getSourceFile()
      const first = sf.getStatements()[0]
      if (first && Node.isExpressionStatement(first) && /^['"]use server['"]$/.test(first.getExpression().getText())) return true
      const fnBody = Node.isFunctionDeclaration(d) ? d.getBody() : undefined
      const s0 = fnBody && Node.isBlock(fnBody) ? fnBody.getStatements()[0] : undefined
      if (s0 && Node.isExpressionStatement(s0) && /^['"]use server['"]$/.test(s0.getExpression().getText())) return true
    }
    return false
  }

  /** Resolves an identifier or member access to a function body, a setter, a prop, or nothing. */
  private resolveFunction(expr: Node, _st: WalkState): FnNode | 'prop' | 'setter' | null {
    if (Node.isPropertyAccessExpression(expr)) {
      const objText = expr.getExpression().getText()
      if (objText === 'props' || objText.startsWith('props.')) return 'prop'
    }
    let sym = expr.getSymbol()
    if (!sym) return null
    if (sym.isAlias()) sym = sym.getAliasedSymbol() ?? sym
    for (let d of sym.getDeclarations()) {
      if (d.getSourceFile().isDeclarationFile() || d.getSourceFile().getFilePath().includes('/node_modules/')) return null
      if (Node.isExportSpecifier(d) || Node.isImportSpecifier(d)) {
        const target = d.getSymbol()?.getAliasedSymbol()?.getDeclarations()[0]
        if (target) d = target
      }
      if (Node.isFunctionDeclaration(d) || Node.isMethodDeclaration(d)) return d
      if (Node.isParameterDeclaration(d)) return 'prop'
      if (Node.isBindingElement(d)) {
        // const [x, setX] = useState() → setter ; ({ onRefresh }) param → prop
        const pattern = d.getParent()
        const holder = pattern?.getParent()
        if (Node.isArrayBindingPattern(pattern) && Node.isVariableDeclaration(holder)) {
          const init = holder.getInitializer()
          const idx = pattern.getElements().indexOf(d)
          if (init && Node.isCallExpression(init) && /^(React\.)?use(State|Reducer)$/.test(init.getExpression().getText()) && idx === 1) return 'setter'
          return null
        }
        if (d.getFirstAncestorByKind(SyntaxKind.Parameter)) return 'prop'
        return null
      }
      if (Node.isVariableDeclaration(d)) {
        let init: Node | undefined = d.getInitializer()
        if (init && Node.isCallExpression(init) && /^(React\.)?useCallback$/.test(init.getExpression().getText())) init = init.getArguments()[0]
        if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init))) return init
        return null
      }
      if (Node.isPropertyAssignment(d)) {
        const init = d.getInitializer()
        if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init))) return init
      }
    }
    return null
  }
}

function containsEarlyExit(stmt: Node): boolean {
  if (Node.isReturnStatement(stmt)) return true
  if (Node.isBlock(stmt)) return stmt.getStatements().some(s => Node.isReturnStatement(s))
  return false
}

function fnName(fn: FnNode): string {
  if (Node.isFunctionDeclaration(fn) || Node.isMethodDeclaration(fn)) return fn.getName() ?? 'anonymous'
  const parent = fn.getParent()
  if (Node.isVariableDeclaration(parent) || Node.isPropertyAssignment(parent)) return parent.getName()
  if (Node.isCallExpression(parent)) {
    const holder = parent.getParent()
    if (Node.isVariableDeclaration(holder)) return holder.getName()
  }
  return 'inline function'
}

function literal(attr: JsxAttribute | undefined): string | null {
  if (!attr) return null
  const init = attr.getInitializer()
  if (!init) return null
  if (Node.isStringLiteral(init)) return init.getLiteralText()
  if (Node.isJsxExpression(init)) {
    const e = init.getExpression()
    if (e && (Node.isStringLiteral(e) || Node.isNoSubstitutionTemplateLiteral(e))) return e.getLiteralText()
  }
  return null
}

function clip(s: string, n = 90): string {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? one.slice(0, n - 1) + '…' : one
}

export function analyzeSource(root: string): SourceIndex {
  return new SourceAnalyzer(root).index()
}
