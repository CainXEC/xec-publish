'use client'

// "Go back" on the /out page. An article link opens /out in its own tab, so going
// back means closing it; browsers that won't allow that get the last page, or home.
export default function GoBackButton({ className }) {
  function goBack() {
    window.close()
    setTimeout(() => {
      if (window.history.length > 1) window.history.back()
      else window.location.href = '/'
    }, 150)
  }
  return (
    <button type="button" className={className} onClick={goBack}>
      Go back
    </button>
  )
}
