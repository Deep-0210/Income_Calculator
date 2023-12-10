import React, { useEffect, useState } from 'react'
import { deleteRequest, getRequest } from '../Service/Service';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Paper from '@mui/material/Paper';
import { EditData } from './Types/Type';

export default function DataPrint({ apiCall, userData, deleteApiCall }: { apiCall: number, userData: Function, deleteApiCall: Function }) {

    const Month = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const [year, setYear] = useState<number[]>([])

    const [rowPerPage, setPowPerPage] = useState(10)
    const [debitAmount, setDebitAmount] = useState(0)
    const [creditAmount, setCreditAmount] = useState(0)
    const [profitLossCalculate, setProfitLossCalculate] = useState(0)
    const [userAllData, setUserAllData] = useState<EditData[]>([])
    const [lastPage, setLastPage] = useState(0)
    let [pageNo, setPageNo] = useState(1)
    const [disabledPrevBtn, setDisabledPrevBtn] = useState(0)
    const [disabledNextBtn, setDisabledNextBtn] = useState(0)
    const [filterMonth, setFilterMonth] = useState(new Date().getMonth() + 1)
    const [filterYear, setFilterYear] = useState(new Date().getFullYear())
    const [totalDebitAmount, setTotalDebitAmount] = useState(0)
    const [totalCreditAmount, setTotalCreditAmount] = useState(0)

    React.useEffect(() => {
        getUserSpentData()
        setPageNo(1)
        setPowPerPage(10)
        setFilterMonth(new Date().getMonth() + 1)
        setFilterYear(new Date().getFullYear())

        const currentYear = new Date().getFullYear();
        const lastYear = new Date().getFullYear() - 10;

        for (let i = currentYear; i >= lastYear; i--) {
            setYear((data) => [...data, i])
        }
        // eslint-disable-next-line
    }, [])

    React.useEffect(() => {
        if (apiCall === 1) {
            getUserSpentData()
        }
        // eslint-disable-next-line
    }, [apiCall])

    // Function to get user spent data
    const getUserSpentData = () => {
        const query = {
            pageNo: pageNo,
            rowPerPage: rowPerPage,
            month: filterMonth,
            year: filterYear
        }

        getRequest(`getAllData?pageNo=${JSON.stringify(query)}`).then((res) => {
            console.log(res)
            setTotalDebitAmount(res?.userTotalDebit[0]?.totalDebitAmount)
            setTotalCreditAmount(res?.userTotalCredit[0]?.totalCreditAmount)
            if ((res.DebitData).length > 0) {
                setDebitAmount(res.DebitData[0]?.totalDebitAmount)
            }
            else {
                setDebitAmount(0)
            }

            if ((res.CreditData).length > 0) {
                setCreditAmount(res.CreditData[0]?.totalCreditAmount)
            }
            else {
                setCreditAmount(0)
            }

            setProfitLossCalculate(((res.CreditData).length > 0 ? res.CreditData[0]?.totalCreditAmount : 0) - ((res.DebitData).length > 0 ? res.DebitData[0]?.totalDebitAmount : 0))

            setUserAllData((res.UserAllDAta).reverse())
            setLastPage(res.length)
        }).catch((err) => {
            console.log(err)
        })
    };

    // Function to give style to debit and credit color
    const amountSpentColor = (e: string): React.CSSProperties => {
        let style: React.CSSProperties = {};

        if (e === "Credit") {
            style = { color: 'green' };
        }
        else {
            style = { color: 'red' };
        }

        return style;
    };

    // Function to call previous page data
    const previousPage = () => {
        if (pageNo === 1) {
            setDisabledPrevBtn(1)
            setDisabledNextBtn(0)
        }
        else {
            setPageNo(--pageNo)
            getUserSpentData()
            setDisabledPrevBtn(0)
            setDisabledNextBtn(0)
        }
    };

    // Function to call next page data
    const nextPage = () => {
        if (lastPage === pageNo) {
            setDisabledNextBtn(1)
            setDisabledPrevBtn(0)
        }
        else {
            setDisabledPrevBtn(0)
            setPageNo(++pageNo)
            getUserSpentData()
            setDisabledNextBtn(0)
        }
    };

    // Function to get click edit button data 
    const getData = (e: React.MouseEvent<HTMLButtonElement>) => {
        const id = (e.target as HTMLButtonElement).id;
        const data = userAllData.filter((d) => d._id === id);
        userData(data)
    };

    // Function to delete userData
    const deleteUSerData = (e: React.MouseEvent<HTMLButtonElement>) => {
        const id = (e.target as HTMLButtonElement).id;
        deleteRequest(`deleteUserData?id=${id}`).then((res) => {
            if (res.Message.includes("Data Deleted Successfully")) {
                deleteApiCall(1)
                getUserSpentData()
            }
            else {
                deleteApiCall(2)
            }
        }).catch((err) => {
            console.log(err)
        })
    }

    // useEffect trigger when rowPerPage will change
    useEffect(() => {
        getUserSpentData()
        // eslint-disable-next-line
    }, [rowPerPage])

    // useEffect trigger when filterMonth will change
    useEffect(() => {
        getUserSpentData()
        // eslint-disable-next-line
    }, [filterMonth])

    // useEffect trigger when filterYear will change
    useEffect(() => {
        getUserSpentData()
        // eslint-disable-next-line
    }, [filterYear])

    return (
        <div>
            <div className='text-white flex justify-between'>
                <div className='flex'>
                    {/* div for select month */}
                    <div className='ps-5'>
                        <span className='ps-1'>Month:</span>
                        <select name="month" value={filterMonth} onChange={(e) => setFilterMonth(parseInt(e.target.value))} id="month" className='rounded-lg w-full h-8 text-black px-2'>
                            <option value="def">Please Select</option>
                            {
                                Month.map((e) => {
                                    return (
                                        <option value={e} key={e}>{e}</option>
                                    )
                                })
                            }
                        </select>
                    </div>

                    {/* div for select year */}
                    <div className='ps-5'>
                        <span className='ps-1'>Year:</span>
                        <select name="year" id="year" value={filterYear} className='rounded-lg w-full h-8 text-black px-2' onChange={(e) => setFilterYear(parseInt(e.target.value))}>
                            <option value="def">Please Select</option>
                            {
                                year?.map((e) => {
                                    return (
                                        <option value={e} key={e}>{e}</option>
                                    )
                                })
                            }
                        </select>
                    </div>
                </div>

                <div className='flex'>
                    <div className='border-2 border-white p-2.5 ms-5 me-5'>
                        {totalDebitAmount <= totalCreditAmount ? <div className='text-center text-green-700 font-semibold'>You are in Plus</div> : <div className='text-center text-red-700 font-semibold'>You are in Minus</div>}
                        <div className='border border-white w-full my-2'></div>
                        <div className='text-center'>{totalCreditAmount - totalDebitAmount}</div>
                    </div>

                    <div className='border-2 border-white p-2.5'>
                        <div className='text-center'>
                            Total Debit Amount
                        </div>
                        <div className='border border-white w-full my-2'></div>
                        <div className='text-center'>{totalDebitAmount}</div>
                    </div>

                    <div className='border-2 border-white p-2.5 ms-5'>
                        <div className='text-center'>
                            Total Credit Amount
                        </div>
                        <div className='border border-white w-full my-2'></div>
                        <div className='text-center'>{totalCreditAmount}</div>
                    </div>

                    <div className='border-2 border-white p-2.5 ms-5'>
                        <div className='text-center'>
                            Debit Amount
                        </div>
                        <div className='border border-white w-full my-2'></div>
                        <div className='text-center'>{debitAmount}</div>
                    </div>

                    <div className='border-2 border-white p-2.5 ms-5'>
                        <div className='text-center'>
                            Credit Amount
                        </div>
                        <div className='border border-white w-full my-2'></div>
                        <div className='text-center'>{creditAmount}</div>
                    </div>

                    <div className='border-2 border-white p-2.5 ms-5 me-5'>
                        {debitAmount <= creditAmount ? <div className='text-center text-green-700 font-semibold'>You are in Plus</div> : <div className='text-center text-red-700 font-semibold'>You are in Minus</div>}
                        <div className='border border-white w-full my-2'></div>
                        <div className='text-center'>{profitLossCalculate}</div>
                    </div>
                </div>
            </div>

            {userAllData.length > 0 ? <div className='mt-10 border-white'>
                <TableContainer component={Paper}>
                    <Table>
                        <TableHead>
                            <TableRow sx={{ border: 2, borderColor: "white" }} className='signUpCard'>
                                <TableCell align="center" sx={{ border: 2, borderColor: "white" }}><span className='text-xl font-semibold text-white'>Amount</span></TableCell>
                                <TableCell align="center" sx={{ border: 2, borderColor: "white" }}><span className='text-xl font-semibold text-white'>Spent Type</span></TableCell>
                                <TableCell align="center" sx={{ border: 2, borderColor: "white" }}><span className='text-xl font-semibold text-white'>Description</span></TableCell>
                                <TableCell align="center" sx={{ border: 2, borderColor: "white" }}><span className='text-xl font-semibold text-white'>Date</span></TableCell>
                                <TableCell align="center" sx={{ border: 2, borderColor: "white" }}><span className='text-xl font-semibold text-white'>Controls</span></TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {userAllData?.map((e: any) => (
                                <TableRow key={e._id} className='bg-[#031d4e]'>
                                    <TableCell align="center" sx={{ border: 2, borderColor: "white" }}> <span className='text-[17px] text-white'>{e.amount}</span></TableCell>
                                    <TableCell align="center" sx={{ border: 2, borderColor: "white" }} style={amountSpentColor(e.amountType)}> <span className='text-[17px] font-semibold'>{e.amountType}</span></TableCell>
                                    <TableCell align="center" sx={{ border: 2, borderColor: "white" }}> <span className='text-[17px] text-white'>{e.description}</span></TableCell>
                                    <TableCell align="center" sx={{ border: 2, borderColor: "white" }}> <span className='text-[17px] text-white'>{e.date}</span> </TableCell>
                                    <TableCell align="center" sx={{ border: 2, borderColor: "white" }}>
                                        <div className='flex justify-center'>
                                            <div>
                                                <button className='bg-green-700 rounded-lg py-2 px-3 text-white font-semibold' id={e._id} onClick={getData}>Edit</button>
                                            </div>

                                            <div className='ms-3'>
                                                <button className='bg-red-700 rounded-lg py-2 px-3 text-white font-semibold' id={e._id} onClick={deleteUSerData}>Delete</button>
                                            </div>
                                        </div>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </TableContainer>
            </div> : ""}

            {userAllData.length > 0 ? <div className='flex pt-5 justify-between pb-10 signUpCard'>

                <div className='text-white font-semibold ps-10 flex'>
                    <div>
                        Rows Per Page:
                    </div>

                    <div className='ps-5'>
                        <select name="rowPerPage" id="rowPerPage" value={rowPerPage} className='h-8 bg-white text-black rounded-lg px-2' onChange={(e) => setPowPerPage(parseInt(e.target.value))}>
                            <option value="10">10</option>
                            <option value="20">20</option>
                            <option value="30">30</option>
                            <option value="40">40</option>
                            <option value="50">50</option>
                        </select>
                    </div>
                </div>

                <div className='flex'>
                    <div className=''>
                        {disabledPrevBtn === 1 ? <button className='bg-blue-700 rounded-lg py-2 px-3'>Prev</button> : <button className='bg-blue-700 rounded-lg py-2 px-3' onClick={previousPage}>Prev</button>}
                    </div>

                    <div className='ps-5 pe-10'>
                        {disabledNextBtn === 1 ? <button className='bg-blue-700 rounded-lg py-2 px-3'>Next</button> : <button className='bg-blue-700 rounded-lg py-2 px-3' onClick={nextPage}>Next</button>}
                    </div>
                </div>
            </div> : ""}
        </div>
    )
}
