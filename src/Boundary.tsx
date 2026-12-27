// Catches render errors in a section (e.g. no WebGL, or the 3D code failed to load offline)
// and shows a short message instead of breaking the whole screen.
import { Component, type ReactNode } from 'react'

export default class Boundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}
