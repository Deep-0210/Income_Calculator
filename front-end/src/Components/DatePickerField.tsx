import { FormEvent, useEffect, useRef, useState } from 'react';
import DatePicker from 'react-datepicker';
import { LuCalendar } from 'react-icons/lu';
import 'react-datepicker/dist/react-datepicker.css';
import './DatePickerField.css';

interface DatePickerFieldProps {
    id: string;
    name?: string;
    value: string;
    onChange: (isoDate: string) => void;
    onBlur?: () => void;
    minDate?: string;
    maxDate?: string;
    required?: boolean;
    disabled?: boolean;
    readOnly?: boolean;
    autoFocus?: boolean;
    placeholder?: string;
    ariaInvalid?: boolean;
    ariaDescribedBy?: string;
    className?: string;
}

function parseIsoDate(iso?: string): Date | undefined {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined;
    const [year, month, day] = iso.split('-').map(Number);
    const parsed = new Date(year, month - 1, day);
    if (
        parsed.getFullYear() !== year
        || parsed.getMonth() !== month - 1
        || parsed.getDate() !== day
    ) {
        return undefined;
    }
    return parsed;
}

function formatIsoDate(date: Date | null): string {
    if (!date || !Number.isFinite(date.getTime())) return '';
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

export default function DatePickerField({
    id,
    name,
    value,
    onChange,
    onBlur,
    minDate = '1900-01-01',
    maxDate,
    required,
    disabled,
    readOnly,
    autoFocus,
    placeholder = 'YYYY-MM-DD',
    ariaInvalid,
    ariaDescribedBy,
    className = 'dashboard-input',
}: DatePickerFieldProps) {
    return (
        <div className="app-datepicker-wrap">
            <DatePicker
                id={id}
                name={name}
                selected={parseIsoDate(value) ?? null}
                onChange={(date: Date | null) => onChange(formatIsoDate(date))}
                onBlur={onBlur}
                minDate={parseIsoDate(minDate)}
                maxDate={parseIsoDate(maxDate)}
                dateFormat="yyyy-MM-dd"
                placeholderText={placeholder}
                required={required}
                disabled={disabled}
                readOnly={readOnly}
                autoFocus={autoFocus}
                showMonthDropdown
                showYearDropdown
                dropdownMode="select"
                autoComplete="off"
                ariaInvalid={ariaInvalid ? 'true' : 'false'}
                ariaDescribedBy={ariaDescribedBy}
                className={`${className} app-datepicker-input`}
                calendarClassName="app-datepicker-calendar"
                popperClassName="app-datepicker-popper"
                popperPlacement="bottom-start"
                showPopperArrow={false}
            />
            <LuCalendar className="app-datepicker-icon" aria-hidden="true" />
        </div>
    );
}

export function DateRangePickerPopover({
    from,
    to,
    onApply,
    onClose,
}: {
    from: string;
    to: string;
    onApply: (from: string, to: string) => void;
    onClose: () => void;
}) {
    const [draftFrom, setDraftFrom] = useState(from);
    const [draftTo, setDraftTo] = useState(to);
    const [error, setError] = useState('');
    const popoverRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        setDraftFrom(from);
        setDraftTo(to);
        setError('');
    }, [from, to]);

    useEffect(() => {
        function handleKeyDown(event: KeyboardEvent) {
            if (event.key === 'Escape') onClose();
        }
        function handlePointerDown(event: MouseEvent) {
            const target = event.target as HTMLElement | null;
            if (!target) return;
            if (popoverRef.current?.contains(target)) return;
            if (target.closest('[data-custom-range-trigger="true"]')) return;
            onClose();
        }
        document.addEventListener('keydown', handleKeyDown);
        document.addEventListener('mousedown', handlePointerDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            document.removeEventListener('mousedown', handlePointerDown);
        };
    }, [onClose]);

    function handleRangeSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const parsedFrom = parseIsoDate(draftFrom);
        const parsedTo = parseIsoDate(draftTo);
        if (!parsedFrom || !parsedTo || draftFrom < '1900-01-01' || draftFrom > draftTo) {
            setError('Choose a valid start and end date.');
            return;
        }
        setError('');
        onApply(draftFrom, draftTo);
    }

    return (
        <div
            ref={popoverRef}
            className="app-daterange-popover"
            role="dialog"
            aria-label="Custom date range"
        >
            <DatePicker
                selectsRange
                inline
                startDate={parseIsoDate(draftFrom) ?? null}
                endDate={parseIsoDate(draftTo) ?? null}
                minDate={parseIsoDate('1900-01-01')}
                maxDate={new Date(new Date().getFullYear() + 1, 11, 31)}
                showMonthDropdown
                showYearDropdown
                dropdownMode="select"
                calendarClassName="app-datepicker-calendar app-daterange-calendar"
                onChange={(dates: [Date | null, Date | null]) => {
                    const [start, end] = dates;
                    const nextFrom = formatIsoDate(start);
                    const nextTo = formatIsoDate(end);
                    setDraftFrom(nextFrom);
                    setDraftTo(nextTo);
                    setError('');
                    if (nextFrom && nextTo) {
                        onApply(nextFrom, nextTo);
                    }
                }}
            />

            <form className="app-daterange-form" onSubmit={handleRangeSubmit} noValidate>
                <div className="app-daterange-inputs">
                    <div className="app-daterange-field">
                        <label htmlFor="custom-range-from">From date</label>
                        <input
                            id="custom-range-from"
                            type="text"
                            inputMode="numeric"
                            placeholder="YYYY-MM-DD"
                            className="dashboard-input"
                            value={draftFrom}
                            onChange={event => {
                                setDraftFrom(event.target.value.trim());
                                setError('');
                            }}
                        />
                    </div>
                    <div className="app-daterange-field">
                        <label htmlFor="custom-range-to">To date</label>
                        <input
                            id="custom-range-to"
                            type="text"
                            inputMode="numeric"
                            placeholder="YYYY-MM-DD"
                            className="dashboard-input"
                            value={draftTo}
                            onChange={event => {
                                setDraftTo(event.target.value.trim());
                                setError('');
                            }}
                        />
                    </div>
                </div>

                {error && <p role="alert" className="dashboard-field-error">{error}</p>}

                <div className="app-daterange-actions">
                    <button type="button" className="dashboard-secondary" onClick={onClose}>
                        Cancel
                    </button>
                    <button type="submit" className="dashboard-primary">
                        Apply range
                    </button>
                </div>
            </form>
        </div>
    );
}
