import { useTheme } from '../context/ThemeContext';

/**
 * Theme Toggle Button
 * Switches between dark and light mode using a switch-style toggle
 */
export default function ThemeToggle() {
  const { isDark, toggleTheme } = useTheme();

  return (
    <>
      <style>{`
        .theme-switch {
          font-size: 17px;
          position: relative;
          display: inline-block;
          width: 3.5em;
          height: 2em;
        }

        .theme-switch input {
          opacity: 0;
          width: 0;
          height: 0;
        }

        .theme-switch .slider {
          position: absolute;
          cursor: pointer;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background-color: ${isDark ? '#522ba7' : '#28096b'};
          transition: 0.5s cubic-bezier(0.4, 0, 0.2, 1);
          border-radius: 30px;
        }

        .theme-switch .slider .thumb {
          position: absolute;
          height: 1.4em;
          width: 1.4em;
          border-radius: 50%;
          left: ${isDark ? 'calc(100% - 1.9em)' : '10%'};
          bottom: 15%;
          box-shadow: ${isDark 
            ? 'inset 15px -4px 0px 15px #fff000'
            : 'inset 8px -4px 0px 0px #fff000'};
          background-color: ${isDark ? '#522ba7' : '#28096b'};
          transition: all 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
          transform: ${isDark ? 'rotate(360deg)' : 'rotate(0deg)'};
        }
      `}</style>
      
      <label className="theme-switch">
        <input
          type="checkbox"
          checked={isDark}
          onChange={toggleTheme}
        />
        <span className="slider">
          <span className="thumb" />
        </span>
      </label>
    </>
  );
}